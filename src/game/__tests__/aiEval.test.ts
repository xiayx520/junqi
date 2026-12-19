import { describe, expect, it } from 'vitest'
import { materialEval } from '../aiEval'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import type { Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>) => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

describe('司令亮旗与军旗压力评估', () => {
  it('司令阵亡的评估代价明显高于普通子力损失', () => {
    const withCommander = stateWith([
      [homeNodeId(0, 5, 2), 'commander', 0],
      [homeNodeId(0, 5, 3), 'platoonCommander', 0],
      [homeNodeId(1, 5, 2), 'companyCommander', 1],
    ])
    const withoutCommander = stateWith([
      [homeNodeId(0, 5, 3), 'platoonCommander', 0],
      [homeNodeId(1, 5, 2), 'companyCommander', 1],
    ])
    expect(materialEval(withCommander.board, 0) - materialEval(withoutCommander.board, 0)).toBeGreaterThan(
      110,
    )
  })

  it('己方棋子越接近敌方军旗，评估越高', () => {
    const near = stateWith([
      [homeNodeId(0, 1, 1), 'commander', 0],
      [homeNodeId(0, 0, 1), 'flag', 1],
    ])
    const far = stateWith([
      [homeNodeId(0, 5, 1), 'commander', 0],
      [homeNodeId(0, 0, 1), 'flag', 1],
    ])
    expect(materialEval(near.board, 0)).toBeGreaterThan(materialEval(far.board, 0))
  })

  it('敌方棋子越接近己方军旗，评估越低', () => {
    const near = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 1, 1), 'commander', 1],
    ])
    const far = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(1, 5, 0), 'commander', 1],
    ])
    expect(materialEval(near.board, 0)).toBeLessThan(materialEval(far.board, 0))
  })

  it('双人自定义阵营按 game.teams 判定敌我', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'commander', 0],
      [homeNodeId(1, 5, 2), 'commander', 2],
    ])
    const teams = { 0: 0, 1: 1, 2: 1, 3: 0 } as const
    expect(materialEval(game.board, 0, teams)).toBeLessThan(materialEval(game.board, 0))
  })

  it('敌方到达己方军旗邻位会受到额外重罚', () => {
    const near = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 1, 1), 'commander', 1],
    ])
    const far = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(1, 5, 0), 'commander', 1],
    ])
    expect(materialEval(near.board, 0)).toBeLessThan(materialEval(far.board, 0) - 20)
  })

  it('工兵在敌方地雷尚存时评估价值更高', () => {
    const withMine = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(1, 0, 2), 'mine', 1],
    ])
    const withoutMine = stateWith([[homeNodeId(0, 5, 2), 'engineer', 0]])
    const diff = materialEval(withMine.board, 0) - materialEval(withoutMine.board, 0)
    expect(diff).toBeGreaterThan(-18)
  })
})
