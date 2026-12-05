import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { applyMove, createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { GameState, Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

describe('单机 AI', () => {
  it('没有合法着法时返回 null', () => {
    const game = createGame(emptyLayouts())
    expect(chooseAiMove(game, 0, 'open')).toBeNull()
  })

  it('能抓住可吃掉的军旗', () => {
    const game = stateWith([
      ['h0-5-2', 'commander', 0],
      ['k2-1', 'flag', 1],
    ])
    const move = chooseAiMove(game, 0, 'open', mulberry32(1))
    expect(move).toEqual({ from: 'h0-5-2', to: 'k2-1' })
  })

  it('暗棋局面下不读取敌方真实棋种', () => {
    const make = (hidden: [PieceType, PieceType]) =>
      stateWith([
        ['h0-5-2', 'commander', 0],
        ['h0-4-2', 'engineer', 0],
        ['k2-1', hidden[0], 1],
        ['k1-1', hidden[1], 1],
      ])

    const a = chooseAiMove(make(['commander', 'bomb']), 0, 'dark', mulberry32(99))
    const b = chooseAiMove(make(['platoonCommander', 'mine']), 0, 'dark', mulberry32(99))

    expect(a).not.toBeNull()
    expect(a).toEqual(b)
  })

  it('三种明暗模式下返回的着法都合法', () => {
    const game = createGame(createRandomLayouts(mulberry32(7)))
    for (const visibility of ['open', 'partner', 'dark'] as const) {
      for (const seat of [0, 1, 2, 3] as const) {
        const legal = getAllLegalMoves(game, seat)
        const move = chooseAiMove(game, seat, visibility, mulberry32(seat + 10))
        expect(legal.length).toBeGreaterThan(0)
        expect(move).not.toBeNull()
        expect(
          legal.some((item) => item.from === move?.from && item.to === move?.to),
        ).toBe(true)
      }
    }
  })

  it('四暗模式自走多个回合保持稳定', () => {
    let game = createGame(createRandomLayouts(mulberry32(2026)))
    const rng = mulberry32(88)
    for (let step = 0; step < 24 && game.winner === null; step += 1) {
      const seat = game.turn
      const move = chooseAiMove(game, seat, 'dark', rng)
      const legal = getAllLegalMoves(game, seat)
      expect(move).not.toBeNull()
      expect(legal.some((item) => item.from === move?.from && item.to === move?.to)).toBe(true)
      if (!move) break
      game = applyMove(game, move).state
    }
    expect(game.moveCount).toBeGreaterThan(0)
  })
})
