import { describe, expect, it } from 'vitest'
import { chooseAiMoveAsync } from '../aiClient'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'

describe('AI 后台搜索入口', () => {
  it('Worker 不可用时回退到同步 AI 并返回合法着法', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
    Object.defineProperty(globalThis, 'Worker', { value: undefined, configurable: true })
    try {
      const game = createGame(createRandomLayouts(mulberry32(7)))
      const legal = getAllLegalMoves(game, game.turn)
      const move = await chooseAiMoveAsync(game, game.turn, 'dark', {
        difficulty: 'heuristic',
        rng: mulberry32(3),
      })
      expect(move).not.toBeNull()
      expect(legal.some((item) => item.from === move?.from && item.to === move?.to)).toBe(true)
    } finally {
      if (original) Object.defineProperty(globalThis, 'Worker', original)
      else delete (globalThis as { Worker?: unknown }).Worker
    }
  })
})
