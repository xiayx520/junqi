import { describe, expect, it } from 'vitest'
import { endgameEval, isEndgame } from '../aiEndgame'
import { materialEval } from '../aiEval'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { createRandomLayouts } from '../setup'
import type { Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>) => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

describe('残局评估', () => {
  it('完整开局不会被判定为残局', () => {
    const game = createGame(createRandomLayouts())
    expect(isEndgame(game)).toBe(false)
  })

  it('少量棋子进入残局模式', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(1, 5, 2), 'mine', 1],
    ])
    expect(isEndgame(game)).toBe(true)
  })

  it('敌方仍有地雷时提高己方工兵价值', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(0, 5, 3), 'platoonCommander', 0],
      [homeNodeId(1, 0, 1), 'mine', 1],
      [homeNodeId(1, 0, 3), 'mine', 1],
    ])
    expect(endgameEval(game.board, 0)).toBeGreaterThan(materialEval(game.board, 0))
  })

  it('没有工兵时剩余敌方地雷会降低评估', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'platoonCommander', 0],
      [homeNodeId(1, 0, 1), 'mine', 1],
      [homeNodeId(1, 0, 3), 'mine', 1],
    ])
    expect(endgameEval(game.board, 0)).toBeLessThan(materialEval(game.board, 0))
  })
})
