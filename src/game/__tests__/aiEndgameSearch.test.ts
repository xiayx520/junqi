import { describe, expect, it } from 'vitest'
import { buildBelief } from '../aiBelief'
import {
  applyWithFlagBonus,
  chooseEndgameSearch,
  shouldUseEndgameSearch,
} from '../aiEndgameSearch'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { GameState, Layout, Move, PieceType, Seat, Team } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (
  entries: Array<[string, PieceType, Seat]>,
  teams?: Record<Seat, Team>,
): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts, teams)
}

describe('极小残局精确搜索', () => {
  it('只在棋子很少时启用', () => {
    const full = createGame(createRandomLayouts(mulberry32(7)))
    expect(shouldUseEndgameSearch(full)).toBe(false)
    const small = stateWith([
      [homeNodeId(0, 1, 1), 'commander', 0],
      [homeNodeId(0, 0, 1), 'flag', 1],
    ])
    expect(shouldUseEndgameSearch(small)).toBe(true)
  })

  it('精确搜索阈值提高到 14 枚棋子', () => {
    const entries = (count: number): Array<[string, PieceType, Seat]> =>
      Array.from({ length: count }, (_, index) => [
        homeNodeId(0, Math.floor(index / 5), index % 5),
        'platoonCommander',
        0,
      ])
    expect(shouldUseEndgameSearch(stateWith(entries(14)))).toBe(true)
    expect(shouldUseEndgameSearch(stateWith(entries(15)))).toBe(false)
  })

  it('能找到直接夺旗的着法', () => {
    const game = stateWith([
      [homeNodeId(0, 1, 1), 'commander', 0],
      [homeNodeId(0, 0, 1), 'flag', 1],
    ])
    const move = chooseEndgameSearch(
      game,
      0,
      buildBelief(game, 0, 'open'),
      mulberry32(1),
      200,
    )
    expect(move).toEqual({ from: homeNodeId(0, 1, 1), to: homeNodeId(0, 0, 1) })
  })

  it('炸弹炸军旗也能在残局搜索中判定为获胜', () => {
    const game = stateWith([
      [homeNodeId(0, 1, 1), 'bomb', 0],
      [homeNodeId(0, 0, 1), 'flag', 1],
    ])
    const move = chooseEndgameSearch(
      game,
      0,
      buildBelief(game, 0, 'open'),
      mulberry32(1),
      200,
    )
    expect(move).toEqual({ from: homeNodeId(0, 1, 1), to: homeNodeId(0, 0, 1) })
  })

  it('极小残局搜索在有限局面返回根座位合法着法', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(1, 1, 1), 'mine', 1],
    ])
    const seat: Seat = 0
    const belief = buildBelief(game, seat, 'open', [], [], {})
    const legalMoves = getAllLegalMoves(game, seat)
    expect(legalMoves.length).toBeGreaterThan(0)
    const move = chooseEndgameSearch(
      game,
      seat,
      belief,
      () => 0.5,
      60,
      () => game.board,
      undefined,
      [],
    )
    expect(move).not.toBeNull()
    const legalKeys = new Set(legalMoves.map((item) => `${item.from}|${item.to}`))
    expect(legalKeys.has(`${move!.from}|${move!.to}`)).toBe(true)
  })
})

describe('残局搜索夺旗奖励符号', () => {
  const from = homeNodeId(0, 1, 1)
  const to = homeNodeId(0, 0, 1)
  const captureMove: Move = { from, to }

  it('根方走子夺敌方军旗记 +5000', () => {
    const state = stateWith([
      [from, 'engineer', 0],
      [to, 'flag', 1],
    ])
    const { child, bonus } = applyWithFlagBonus(state, captureMove, 0)
    expect(bonus).toBe(5000)
    expect(child.board[to]).toEqual({ id: from, type: 'engineer', owner: 0 })
  })

  it('敌方走子夺根方军旗记 -5000', () => {
    const state = stateWith([
      [from, 'engineer', 1],
      [to, 'flag', 0],
    ])
    const enemyState = { ...state, turn: 1 as Seat }
    const { bonus } = applyWithFlagBonus(enemyState, captureMove, 0)
    expect(bonus).toBe(-5000)
  })

  it('按 teams 判定阵营而非座位奇偶（双人局坐 1/3 位）', () => {
    const duelTeams: Record<Seat, Team> = { 0: 0, 1: 0, 2: 0, 3: 1 }
    const state = stateWith(
      [
        [from, 'engineer', 3],
        [to, 'flag', 1],
      ],
      duelTeams,
    )
    const enemyState = { ...state, turn: 3 as Seat }
    expect(applyWithFlagBonus(enemyState, captureMove, 1).bonus).toBe(-5000)
    const allyState = stateWith(
      [
        [from, 'engineer', 1],
        [to, 'flag', 3],
      ],
      duelTeams,
    )
    expect(applyWithFlagBonus({ ...allyState, turn: 1 as Seat }, captureMove, 1).bonus).toBe(5000)
  })

  it('未夺旗不给奖励', () => {
    const state = stateWith([[from, 'engineer', 0]])
    expect(applyWithFlagBonus(state, captureMove, 0).bonus).toBe(0)
  })
})
