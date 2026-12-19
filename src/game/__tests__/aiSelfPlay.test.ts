import { describe, expect, it } from 'vitest'
import { DEFAULT_AI_TUNING, resolveTuning } from '../aiTuning'
import { playSelfPlayGame, runOfflineTuning } from '../aiSelfPlay'

describe('离线自对弈调参', () => {
  it('权重默认为标准值，可覆盖部分字段', () => {
    expect(resolveTuning()).toEqual(DEFAULT_AI_TUNING)
    expect(resolveTuning({ openingWeight: 1.35 })).toEqual({
      ...DEFAULT_AI_TUNING,
      openingWeight: 1.35,
    })
  })

  it('确定性自对弈产生可复现结果', () => {
    const options = {
      seed: 7,
      difficulty: 'random' as const,
      visibility: 'open' as const,
      maxMoves: 8,
    }
    const first = playSelfPlayGame(options)
    const second = playSelfPlayGame(options)
    expect(second.seed).toBe(first.seed)
    expect(second.winner).toBe(first.winner)
    expect(second.truncated).toBe(first.truncated)
    expect(second.moves).toBe(first.moves)
    expect(first.moves).toBeLessThanOrEqual(8)
    expect(first.truncated).toBe(first.winner === null)
  })

  it('离线调参对候选权重评估并返回最佳配置', () => {
    const result = runOfflineTuning({
      seed: 3,
      gamesPerCandidate: 1,
      difficulty: 'random',
      visibility: 'open',
      maxMoves: 6,
      candidates: [
        { id: 'baseline', tuning: {} },
        { id: 'opening-strong', tuning: { openingWeight: 1.35 } },
      ],
    })
    expect(result.results).toHaveLength(2)
    expect(result.best).toBe(result.results[0])
    expect(result.gamesPerCandidate).toBe(1)
    for (const item of result.results) {
      expect(item.games).toBe(1)
      expect(item.wins + item.losses + item.draws).toBe(1)
      expect(item.score).toBeGreaterThanOrEqual(0)
      expect(item.score).toBeLessThanOrEqual(1)
    }
  })
})
