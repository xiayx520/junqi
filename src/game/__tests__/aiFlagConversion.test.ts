import { describe, expect, it } from 'vitest'
import { chooseAiMove, type AiMoveTrace } from '../ai'
import { buildBelief } from '../aiBelief'
import {
  chooseFlagConversionSearch,
  shouldUseEndgameSearch,
  shouldUseFlagConversionSearch,
} from '../aiEndgameSearch'
import { flagConversionBonus } from '../aiTactics'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { mulberry32 } from '../setup'
import type { GameState, Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

// 补足总棋子数使其高于全盘精确搜索阈值，同时保持极低可移动棋子数
const endgameFiller = (): Array<[string, PieceType, Seat]> => {
  const entries: Array<[string, PieceType, Seat]> = []
  for (let index = 0; index < 12; index += 1) {
    entries.push([
      homeNodeId(2, Math.floor(index / 5), index % 5),
      'mine',
      2,
    ])
  }
  return entries
}

describe('夺旗收束与残局夺旗验证搜索', () => {
  it('直接夺旗与军旗邻位的收束评分高于普通远距离移动', () => {
    const flagNode = homeNodeId(0, 0, 1)
    const attackerNode = homeNodeId(0, 1, 1)
    const farNode = homeNodeId(0, 4, 0)
    const game = stateWith([
      [homeNodeId(0, 0, 3), 'flag', 0],
      [attackerNode, 'commander', 0],
      [farNode, 'platoonCommander', 0],
      [flagNode, 'flag', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const capture = flagConversionBonus(
      game,
      0,
      { from: attackerNode, to: flagNode },
      belief,
    )
    const farMove = flagConversionBonus(
      game,
      0,
      { from: farNode, to: homeNodeId(0, 5, 0) },
      belief,
    )
    expect(capture).toBeGreaterThan(60)
    expect(farMove).toBe(0)
  })

  it('暗棋下只按军旗候选位奖励攻击与占邻位，不读取暗子真实棋种', () => {
    const candidateA = homeNodeId(0, 0, 1)
    const candidateB = homeNodeId(0, 0, 3)
    const attackerNode = homeNodeId(0, 1, 1)
    const game = stateWith([
      [attackerNode, 'commander', 0],
      [candidateA, 'flag', 1],
      [candidateB, 'platoonCommander', 1],
    ])
    const belief = buildBelief(game, 0, 'dark')
    const attackCandidate = flagConversionBonus(
      game,
      0,
      { from: attackerNode, to: candidateA },
      belief,
    )
    const attackOther = flagConversionBonus(
      game,
      0,
      { from: attackerNode, to: candidateB },
      belief,
    )
    expect(belief.seats.get(1)?.flagNodes).toEqual(
      expect.arrayContaining([candidateA, candidateB]),
    )
    expect(attackCandidate).toBeGreaterThan(0)
    expect(attackCandidate).toBeCloseTo(attackOther, 5)
  })

  it('非残局且未僵持时不奖励对隐藏军旗候选位的开局冲锋，可见军旗仍最高优先', () => {
    const candidateA = homeNodeId(0, 0, 1)
    const candidateB = homeNodeId(0, 0, 3)
    const attackerNode = homeNodeId(0, 1, 1)
    const movableFiller: Array<[string, PieceType, Seat]> = []
    for (let index = 0; index < 22; index += 1) {
      movableFiller.push([
        homeNodeId(2, 1 + Math.floor(index / 5), index % 5),
        'platoonCommander',
        2,
      ])
    }
    const darkGame = stateWith([
      [attackerNode, 'commander', 0],
      [candidateA, 'flag', 1],
      [candidateB, 'platoonCommander', 1],
      ...movableFiller,
    ])
    const darkBonus = flagConversionBonus(
      darkGame,
      0,
      { from: attackerNode, to: candidateA },
      buildBelief(darkGame, 0, 'dark'),
    )
    expect(darkBonus).toBe(0)

    const openGame = stateWith([
      [attackerNode, 'commander', 0],
      [candidateA, 'flag', 1],
      ...movableFiller,
    ])
    const visibleBonus = flagConversionBonus(
      openGame,
      0,
      { from: attackerNode, to: candidateA },
      buildBelief(openGame, 0, 'open'),
    )
    expect(visibleBonus).toBeGreaterThan(60)
  })

  it('总棋子超过精确搜索阈值但已进入残局时，验证搜索能直接夺旗', () => {
    const flagNode = homeNodeId(0, 0, 1)
    const attackerNode = homeNodeId(0, 1, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 3), 'flag', 0],
      [attackerNode, 'commander', 0],
      [flagNode, 'flag', 1],
      ...endgameFiller(),
    ])
    const belief = buildBelief(game, 0, 'open')
    expect(shouldUseEndgameSearch(game)).toBe(false)
    expect(shouldUseFlagConversionSearch(game, 0, belief)).toBe(true)
    const move = chooseFlagConversionSearch(
      game,
      0,
      belief,
      mulberry32(1),
      200,
    )
    expect(move).toEqual({ from: attackerNode, to: flagNode })
  })

  it('两步内强制夺旗由验证搜索接管，而不是只靠距离先验', () => {
    const flagNode = homeNodeId(0, 0, 1)
    const approachNode = homeNodeId(0, 1, 1)
    const attackerNode = homeNodeId(0, 2, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 3), 'flag', 0],
      [attackerNode, 'commander', 0],
      [flagNode, 'flag', 1],
      // 对手有一枚远离战场的可移动棋子，避免其因无子可走被直接判负
      [homeNodeId(1, 2, 1), 'engineer', 1],
      ...endgameFiller(),
    ])
    const belief = buildBelief(game, 0, 'open')
    expect(shouldUseFlagConversionSearch(game, 0, belief)).toBe(true)
    const move = chooseFlagConversionSearch(
      game,
      0,
      belief,
      mulberry32(1),
      300,
    )
    expect(move).toEqual({ from: attackerNode, to: approachNode })
  })

  it('关闭夺旗验证搜索时，MCTS 仍把两步夺旗着法注入根候选并优先推演', () => {
    const flagNode = homeNodeId(0, 0, 1)
    const approachNode = homeNodeId(0, 1, 1)
    const attackerNode = homeNodeId(0, 2, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 3), 'flag', 0],
      [attackerNode, 'commander', 0],
      [flagNode, 'flag', 1],
      [homeNodeId(1, 2, 1), 'engineer', 1],
      ...endgameFiller(),
    ])
    const move = chooseAiMove(game, 0, 'open', {
      difficulty: 'mcts',
      rng: mulberry32(3),
      timeBudgetMs: Number.POSITIVE_INFINITY,
      tuning: { endgameSearchMaxPieces: 0, mctsMaxIterations: 600 },
    })
    expect(move).toEqual({ from: attackerNode, to: approachNode })
  })

  it('启发式、浅层搜索与 MCTS 都接入夺旗验证并记录触发', () => {
    const flagNode = homeNodeId(0, 0, 1)
    const attackerNode = homeNodeId(0, 1, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 3), 'flag', 0],
      [attackerNode, 'commander', 0],
      [flagNode, 'flag', 1],
      ...endgameFiller(),
    ])
    for (const difficulty of ['heuristic', 'search', 'mcts'] as const) {
      const trace: AiMoveTrace = { flagConversionMoves: 0 }
      const move = chooseAiMove(game, 0, 'open', {
        difficulty,
        rng: mulberry32(2),
        timeBudgetMs: 400,
        trace,
      })
      expect(move).toEqual({ from: attackerNode, to: flagNode })
      expect(trace.flagConversionMoves).toBe(1)
    }
  })
})