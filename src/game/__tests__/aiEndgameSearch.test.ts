import { describe, expect, it } from 'vitest'
import { buildBelief } from '../aiBelief'
import { chooseEndgameSearch, shouldUseEndgameSearch } from '../aiEndgameSearch'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { GameState, Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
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

  it('精确搜索阈值提高到 10 枚棋子', () => {
    const entries = (count: number): Array<[string, PieceType, Seat]> =>
      Array.from({ length: count }, (_, index) => [
        homeNodeId(0, Math.floor(index / 5), index % 5),
        'platoonCommander',
        0,
      ])
    expect(shouldUseEndgameSearch(stateWith(entries(10)))).toBe(true)
    expect(shouldUseEndgameSearch(stateWith(entries(11)))).toBe(false)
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
})
