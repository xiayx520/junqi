import { describe, expect, it } from 'vitest'
import { DEFAULT_TUNING_CANDIDATES, finalizeOfflineTuning, resolvePositiveGames, runOfflineTuning } from '../aiSelfPlay'

describe('离线自对弈局数校验', () => {
  it('resolvePositiveGames 只接受正整数，默认回退 2', () => {
    expect(resolvePositiveGames(undefined)).toBe(2)
    expect(resolvePositiveGames(1)).toBe(1)
    expect(resolvePositiveGames(10)).toBe(10)
    for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => resolvePositiveGames(value)).toThrow(/每候选局数必须为正整数/)
    }
  })

  it('非法 gamesPerCandidate 不再被 Math.max(1, ...) 静默改写为 1', () => {
    expect(() =>
      runOfflineTuning({
        gamesPerCandidate: 0,
        candidates: DEFAULT_TUNING_CANDIDATES.slice(0, 1),
        difficulty: 'random',
        maxMoves: 3,
      }),
    ).toThrow(/每候选局数必须为正整数/)
    expect(() => finalizeOfflineTuning([], { gamesPerCandidate: 0 })).toThrow(
      /每候选局数必须为正整数/,
    )
  })
})
