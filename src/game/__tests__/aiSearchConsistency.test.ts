import { describe, expect, it } from 'vitest'
import { applyFast } from '../aiSearch'
import { centerNodeId, homeNodeId } from '../board'
import { applyMove, createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { GameState, Layout, Move, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

// AI 快速推演有意不生成战报，其余影响规则与搜索的字段必须完全一致。
const comparable = (state: GameState) => {
  const { record: _record, ...rest } = state
  return rest
}

const expectFastMatches = (state: GameState, move: Move): GameState => {
  const before = structuredClone(state)
  const input = { from: move.from, to: move.to, path: [] }
  const expected = applyMove(state, input).state
  const actual = applyFast(state, input)
  expect(comparable(actual)).toEqual(comparable(expected))
  expect(state).toEqual(before)
  return expected
}

const checkSequence = (initial: GameState, plies: number) => {
  let state = initial
  for (let step = 0; step < plies && state.winner === null; step += 1) {
    const moves = getAllLegalMoves(state, state.turn)
    expect(moves.length).toBeGreaterThan(0)
    for (const move of moves) expectFastMatches(state, move)
    const next =
      moves.find(
        (move) => applyMove(state, { from: move.from, to: move.to, path: [] }).state.winner === null,
      ) ?? moves[0]
    state = applyMove(state, { from: next.from, to: next.to, path: [] }).state
  }
}

describe('AI 快速推演与正式规则引擎一致性', () => {
  for (const visibility of ['dark', 'partner'] as const) {
    it(`${visibility} 模式的随机合法着法逐项一致`, () => {
      checkSequence(createGame(createRandomLayouts(mulberry32(visibility === 'dark' ? 31 : 47))), 24)
    })
  }

  it('双人阵营与空位出局状态下逐项一致', () => {
    const layouts = createRandomLayouts(mulberry32(59))
    layouts[1] = {}
    layouts[3] = {}
    const game = createGame(layouts, { 0: 0, 1: 0, 2: 1, 3: 0 })
    game.eliminated = { ...game.eliminated, 1: true, 3: true }
    checkSequence(game, 24)
  })

  it('下一家无棋可走时同样判出局并继续结算回合', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(2, 0, 1), 'flag', 2],
      [homeNodeId(3, 0, 1), 'flag', 3],
    ])
    const move = { from: homeNodeId(0, 5, 2), to: centerNodeId(2, 1) }
    expect(getAllLegalMoves(game, 0).some((item) => item.from === move.from && item.to === move.to)).toBe(true)
    const actual = applyFast(game, move)
    expectFastMatches(game, move)
    expect(actual.eliminated[1]).toBe(true)
    expect(actual.winner).toBe(0)
  })

  it('第 70 个无吃子着法同样判和且不推进终局回合', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(1, 5, 2), 'engineer', 1],
      [homeNodeId(2, 5, 2), 'engineer', 2],
      [homeNodeId(3, 5, 2), 'engineer', 3],
    ])
    game.noCaptureMoves = 69
    const move = { from: homeNodeId(0, 5, 2), to: centerNodeId(2, 1) }
    const actual = applyFast(game, move)
    expectFastMatches(game, move)
    expect(actual.winner).toBe('draw')
    expect(actual.turn).toBe(game.turn)
  })

  it('第 70 个无吃子着法与下一家无棋可走同时成立时先判淘汰', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(1, 1, 1), 'mine', 1],
      [homeNodeId(2, 5, 2), 'engineer', 2],
      [homeNodeId(3, 5, 2), 'engineer', 3],
    ])
    game.noCaptureMoves = 69
    const move = { from: homeNodeId(0, 5, 2), to: centerNodeId(2, 1) }
    const actual = applyFast(game, move)
    expectFastMatches(game, move)
    expect(actual.eliminated[1]).toBe(true)
    expect(actual.winner).toBe('draw')
    expect(actual.turn).toBe(2)
  })

  it('夺旗后的撤子、阵营胜负和终局回合同步一致', () => {
    const game = stateWith([
      [homeNodeId(0, 1, 1), 'commander', 0],
      [homeNodeId(0, 0, 1), 'flag', 1],
    ])
    game.eliminated = { ...game.eliminated, 3: true }
    const move = { from: homeNodeId(0, 1, 1), to: homeNodeId(0, 0, 1) }
    const actual = applyFast(game, move)
    expectFastMatches(game, move)
    expect(actual.eliminated[1]).toBe(true)
    expect(actual.winner).toBe(0)
    expect(actual.turn).toBe(game.turn)
  })
})
