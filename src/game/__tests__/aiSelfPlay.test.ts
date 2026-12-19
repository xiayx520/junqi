import { describe, expect, it } from 'vitest'
import { DEFAULT_AI_TUNING, resolveTuning } from '../aiTuning'
import {
  decideAutoApply,
  playSelfPlayGame,
  runOfflineTuning,
  type OfflineTuningResult,
} from '../aiSelfPlay'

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

  it('自动写回仅在候选权重严格优于 baseline 时生效', () => {
    const candidate = (id: string, score: number, openingWeight: number) => ({
      id,
      tuning: { ...DEFAULT_AI_TUNING, openingWeight },
      games: 4,
      wins: score * 4,
      losses: 0,
      draws: 0,
      truncated: 0,
      score,
      avgMoves: 100,
      avgDurationMs: 10,
    })
    const baseline = candidate('baseline', 0.5, 1)
    const stronger = candidate('opening-strong', 0.75, 1.35)
    const tied = candidate('opening-light', 0.5, 0.75)
    const makeResult = (best: ReturnType<typeof candidate>): OfflineTuningResult => ({
      seed: 1,
      gamesPerCandidate: 4,
      difficulty: 'mcts',
      visibility: 'dark',
      results: [best, baseline],
      best,
    })

    const accepted = decideAutoApply(makeResult(stronger))
    expect(accepted.apply).toBe(true)
    expect(accepted.tuning.openingWeight).toBe(1.35)

    expect(decideAutoApply(makeResult(baseline)).apply).toBe(false)
    expect(decideAutoApply(makeResult(tied)).apply).toBe(false)

    const noisy = { ...candidate('opening-strong', 0.75, 1.35), scoreLower: 0.4 }
    expect(decideAutoApply(makeResult(noisy)).apply).toBe(false)
  })

  it('搜索与残局参数可通过统一调参覆盖', () => {
    const tuned = resolveTuning({
      endgameSearchMaxPieces: 8,
      quiescenceDepth: 2,
      quiescenceEndgameDepth: 5,
      mctsC: 60,
      mctsWorlds: 4,
      mctsMaxIterations: 128,
    })
    expect(tuned.endgameSearchMaxPieces).toBe(8)
    expect(tuned.quiescenceDepth).toBe(2)
    expect(tuned.quiescenceEndgameDepth).toBe(5)
    expect(tuned.mctsC).toBe(60)
    expect(tuned.mctsWorlds).toBe(4)
    expect(tuned.mctsMaxIterations).toBe(128)
  })
})
