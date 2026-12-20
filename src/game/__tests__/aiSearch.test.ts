import { describe, expect, it } from 'vitest'
import { buildBelief, createBeliefSampler } from '../aiBelief'
import { chooseMcts, quiescence } from '../aiSearch'
import { centerNodeId, homeNodeId } from '../board'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { GameState, Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

describe('PUCT 与吃子静态搜索', () => {
  it('静态搜索会计算反吃损失，而不是只看眼前吃子', () => {
    const game = stateWith([
      [centerNodeId(2, 1), 'divisionCommander', 0],
      [centerNodeId(1, 1), 'commander', 1],
    ])
    // 轮到敌方，敌司令可以吃掉我方师长
    const state: GameState = { ...game, turn: 1 }
    const stand = quiescence(state, 0, -Infinity, Infinity, { depth: 0 })
    const searched = quiescence(state, 0, -Infinity, Infinity, { depth: 4 })
    expect(searched).toBeLessThan(stand - 30)
  })

  it('PUCT 会避开会被立即反吃的亏本交换', () => {
    const capture = { from: homeNodeId(0, 5, 2), to: centerNodeId(2, 1) }
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'divisionCommander', 0],
      [homeNodeId(0, 4, 0), 'platoonCommander', 0],
      [centerNodeId(2, 1), 'platoonCommander', 1],
      [centerNodeId(1, 1), 'commander', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const rng = mulberry32(5)
    const sampler = createBeliefSampler(game, belief, rng, { poolSize: 16 })
    const move = chooseMcts(game, 0, belief, rng, 300, 4000, sampler)
    expect(move).not.toBeNull()
    expect(move).not.toEqual(capture)
  })

  it('PUCT 在暗棋信念下返回合法着法', () => {
    const game = createGame(createRandomLayouts(mulberry32(9)))
    const seat = game.turn
    const belief = buildBelief(game, seat, 'dark')
    const rng = mulberry32(2)
    const sampler = createBeliefSampler(game, belief, rng, { poolSize: 16 })
    const move = chooseMcts(game, seat, belief, rng, 120, 500, sampler)
    const legal = getAllLegalMoves(game, seat)
    expect(move).not.toBeNull()
    expect(legal.some((item) => item.from === move?.from && item.to === move?.to)).toBe(true)
  })

  it('共享信息集 PUCT 能找到直接夺旗着法', () => {
    const game = stateWith([
      [homeNodeId(0, 1, 1), 'commander', 0],
      [homeNodeId(0, 0, 1), 'flag', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const rng = mulberry32(3)
    const move = chooseMcts(game, 0, belief, rng, 120, 120)
    expect(move).toEqual({ from: homeNodeId(0, 1, 1), to: homeNodeId(0, 0, 1) })
  })
})
