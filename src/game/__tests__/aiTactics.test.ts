import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { buildBelief } from '../aiBelief'
import { quickMoveScore } from '../aiEval'
import { estimateTarget, tacticalBonus } from '../aiTactics'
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

const fixedRng = () => 0

describe('工兵排雷与炸弹换子战术', () => {
  it('工兵拆雷的快速评分高于打普通小子', () => {
    const mineGame = stateWith([
      [homeNodeId(0, 3, 0), 'engineer', 0],
      [homeNodeId(0, 2, 0), 'mine', 1],
    ])
    const mineMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    expect(quickMoveScore(mineGame.board, mineMove, fixedRng)).toBeGreaterThan(25)

    const smallGame = stateWith([
      [homeNodeId(0, 3, 0), 'engineer', 0],
      [homeNodeId(0, 2, 0), 'platoonCommander', 1],
    ])
    const smallMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    expect(quickMoveScore(mineGame.board, mineMove, fixedRng)).toBeGreaterThan(
      quickMoveScore(smallGame.board, smallMove, fixedRng),
    )
  })

  it('炸弹炸大棋的评分明显高于炸小子或地雷', () => {
    const commanderGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'commander', 1],
    ])
    const commanderMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    const commanderScore = quickMoveScore(commanderGame.board, commanderMove, fixedRng)

    const platoonGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'platoonCommander', 1],
    ])
    const platoonScore = quickMoveScore(platoonGame.board, commanderMove, fixedRng)

    const mineGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'mine', 1],
    ])
    const mineScore = quickMoveScore(mineGame.board, commanderMove, fixedRng)

    expect(commanderScore).toBeGreaterThan(50)
    expect(commanderScore).toBeGreaterThan(platoonScore)
    expect(commanderScore).toBeGreaterThan(mineScore)
    expect(mineScore).toBeLessThan(0)
  })

  it('工兵优先攻击可见地雷而不是普通棋子', () => {
    const game = stateWith([
      [homeNodeId(0, 3, 0), 'engineer', 0],
      [homeNodeId(0, 2, 0), 'mine', 1],
      [homeNodeId(1, 4, 3), 'platoonCommander', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const mineMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    const otherMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 4, 1) }
    expect(tacticalBonus(game, 0, mineMove, belief)).toBeGreaterThan(
      tacticalBonus(game, 0, otherMove, belief),
    )
  })

  it('炸弹优先攻击可见大棋，不主动炸小棋或地雷', () => {
    const commanderGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'commander', 1],
    ])
    const commanderMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    const commanderBelief = buildBelief(commanderGame, 0, 'open')
    const commanderBonus = tacticalBonus(commanderGame, 0, commanderMove, commanderBelief)

    const platoonGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'platoonCommander', 1],
    ])
    const platoonBonus = tacticalBonus(platoonGame, 0, commanderMove, buildBelief(platoonGame, 0, 'open'))

    const mineGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'mine', 1],
    ])
    const mineBonus = tacticalBonus(mineGame, 0, commanderMove, buildBelief(mineGame, 0, 'open'))

    expect(commanderBonus).toBeGreaterThan(platoonBonus)
    expect(commanderBonus).toBeGreaterThan(mineBonus)
    expect(mineBonus).toBeLessThan(0)
  })

  it('暗棋下工兵仍会估算后排暗子的地雷概率', () => {
    const game = stateWith([
      [homeNodeId(0, 2, 3), 'engineer', 0],
      [homeNodeId(0, 2, 4), 'engineer', 0],
      [homeNodeId(0, 1, 3), 'mine', 1],
    ])
    const belief = buildBelief(game, 0, 'dark')
    const move = { from: homeNodeId(0, 2, 3), to: homeNodeId(0, 1, 3) }
    const estimate = estimateTarget(game, move, belief)
    expect(estimate).not.toBeNull()
    expect(estimate?.known).toBe(false)
    expect(estimate?.mineProbability ?? 0).toBeGreaterThan(0)
    expect(tacticalBonus(game, 0, move, belief)).toBeGreaterThan(0)
  })

  it('只剩最后一名工兵且敌方仍有地雷时会更加谨慎', () => {
    const oneEngineer = stateWith([
      [homeNodeId(0, 2, 3), 'engineer', 0],
      [homeNodeId(0, 1, 3), 'mine', 1],
    ])
    const twoEngineers = stateWith([
      [homeNodeId(0, 2, 3), 'engineer', 0],
      [homeNodeId(0, 2, 4), 'engineer', 0],
      [homeNodeId(0, 1, 3), 'mine', 1],
    ])
    const move = { from: homeNodeId(0, 2, 3), to: homeNodeId(0, 1, 3) }
    expect(
      tacticalBonus(twoEngineers, 0, move, buildBelief(twoEngineers, 0, 'dark')),
    ).toBeGreaterThan(tacticalBonus(oneEngineer, 0, move, buildBelief(oneEngineer, 0, 'dark')))
  })

  it('AI 在多个选择中优先用炸弹炸司令', () => {
    const bombNode = homeNodeId(0, 3, 0)
    const commanderNode = homeNodeId(0, 2, 0)
    const game = stateWith([
      [bombNode, 'bomb', 0],
      [homeNodeId(0, 3, 2), 'platoonCommander', 0],
      [commanderNode, 'commander', 1],
    ])
    const move = chooseAiMove(game, 0, 'open', {
      difficulty: 'heuristic',
      rng: mulberry32(1),
    })
    expect(move).toEqual({ from: bombNode, to: commanderNode })
  })

  it('AI 在多个选择中优先用工兵排雷', () => {
    const engineerNode = homeNodeId(0, 3, 0)
    const mineNode = homeNodeId(0, 2, 0)
    const game = stateWith([
      [engineerNode, 'engineer', 0],
      [homeNodeId(0, 3, 2), 'platoonCommander', 0],
      [mineNode, 'mine', 1],
    ])
    const move = chooseAiMove(game, 0, 'open', {
      difficulty: 'heuristic',
      rng: mulberry32(1),
    })
    expect(move).toEqual({ from: engineerNode, to: mineNode })
  })

  it('炸弹炸军旗视为直接获胜', () => {
    const bombNode = homeNodeId(0, 3, 0)
    const flagNode = homeNodeId(0, 2, 0)
    const game = stateWith([
      [bombNode, 'bomb', 0],
      [homeNodeId(0, 3, 2), 'platoonCommander', 0],
      [flagNode, 'flag', 1],
    ])
    const move = { from: bombNode, to: flagNode }
    expect(quickMoveScore(game.board, move, fixedRng)).toBe(10_000)
    const belief = buildBelief(game, 0, 'open')
    expect(tacticalBonus(game, 0, move, belief)).toBeGreaterThan(50)
    expect(
      chooseAiMove(game, 0, 'open', { difficulty: 'heuristic', rng: mulberry32(1) }),
    ).toEqual(move)
  })
})
