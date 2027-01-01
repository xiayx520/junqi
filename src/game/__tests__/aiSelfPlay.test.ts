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

  it('resolveTuning 对非有限与不合理值回退默认，并保留合法自定义值', () => {
    expect(resolveTuning({ mctsWorlds: 0 }).mctsWorlds).toBe(DEFAULT_AI_TUNING.mctsWorlds)
    expect(resolveTuning({ mctsWorlds: -3 }).mctsWorlds).toBe(DEFAULT_AI_TUNING.mctsWorlds)
    expect(resolveTuning({ mctsWorlds: Number.NaN }).mctsWorlds).toBe(
      DEFAULT_AI_TUNING.mctsWorlds,
    )
    expect(resolveTuning({ mctsWorlds: Number.POSITIVE_INFINITY }).mctsWorlds).toBe(
      DEFAULT_AI_TUNING.mctsWorlds,
    )
    expect(resolveTuning({ openingWeight: -1 }).openingWeight).toBe(
      DEFAULT_AI_TUNING.openingWeight,
    )
    expect(resolveTuning({ mctsMaxIterations: 0 }).mctsMaxIterations).toBe(
      DEFAULT_AI_TUNING.mctsMaxIterations,
    )
    expect(resolveTuning({ quiescenceDepth: 2.6 }).quiescenceDepth).toBe(3)
    expect(resolveTuning({ mctsWorlds: 999 }).mctsWorlds).toBeLessThanOrEqual(64)
    // 有意义的 0 与合法自定义值必须原样保留
    expect(resolveTuning({ rootThreatWeight: 0 }).rootThreatWeight).toBe(0)
    expect(resolveTuning({ endgameSearchMaxPieces: 0 }).endgameSearchMaxPieces).toBe(0)
    expect(resolveTuning({ endgameKnowledgeMaxMovablePieces: 0 }).endgameKnowledgeMaxMovablePieces).toBe(0)
    expect(resolveTuning({ openingWeight: 1.35, mctsWorlds: 4 })).toEqual({
      ...DEFAULT_AI_TUNING,
      openingWeight: 1.35,
      mctsWorlds: 4,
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
    expect(first.teamMaterial).toHaveLength(2)
    expect(first.teamMetrics).toHaveLength(2)
    expect(first.teamMetrics[0].flagWin).toBeGreaterThanOrEqual(0)
    expect(first.teamMetrics[1].engineerMoves).toBeGreaterThanOrEqual(0)
    expect(first.activation.randomMoves).toBe(first.moves)
    expect(first.activation.openingBookMoves).toBe(0)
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
      expect(item.attackMetrics).toBeDefined()
      expect(item.attackMetrics?.flagWins).toBeGreaterThanOrEqual(0)
      expect(item.attackMetrics?.engineerAttacks).toBeGreaterThanOrEqual(0)
    }
  })

  it('离线调参按候选与局次上报进度', () => {
    const events: Array<{
      candidateId: string
      game: number
      games: number
      moves: number
      durationMs: number
    }> = []
    runOfflineTuning({
      seed: 3,
      gamesPerCandidate: 2,
      difficulty: 'random',
      visibility: 'open',
      maxMoves: 4,
      candidates: [
        { id: 'baseline', tuning: {} },
        { id: 'copy', tuning: {} },
      ],
      onProgress: (progress) => events.push(progress),
    })
    expect(events).toHaveLength(4)
    expect(events.map((event) => `${event.candidateId}:${event.game}/${event.games}`)).toEqual([
      'baseline:1/2',
      'baseline:2/2',
      'copy:1/2',
      'copy:2/2',
    ])
    expect(events.every((event) => event.moves >= 0 && event.durationMs >= 0)).toBe(true)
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

  it('配对比较输出差值置信下界，同配置候选不会优于 baseline', () => {
    const result = runOfflineTuning({
      seed: 5,
      gamesPerCandidate: 2,
      difficulty: 'random',
      visibility: 'open',
      maxMoves: 4,
      truncationScoring: 'material',
      candidates: [
        { id: 'baseline', tuning: {} },
        { id: 'copy', tuning: {} },
      ],
    })
    expect(result.truncationScoring).toBe('material')
    const baseline = result.results.find((item) => item.id === 'baseline')
    const copy = result.results.find((item) => item.id === 'copy')
    expect(baseline?.scoreDelta).toBe(0)
    expect(baseline?.deltaLower).toBe(0)
    expect(copy?.scoreDelta).toBeCloseTo(0)
    expect(copy?.deltaLower).toBeCloseTo(0)
    expect(copy?.beatsBaseline).toBe(false)
  })

  it('候选参数未触发相关逻辑时标记为未生效', () => {
    const result = runOfflineTuning({
      seed: 5,
      gamesPerCandidate: 2,
      difficulty: 'random',
      visibility: 'open',
      maxMoves: 4,
      candidates: [
        { id: 'baseline', tuning: {} },
        { id: 'endgame-strong', tuning: { endgameKnowledgeWeight: 1.4 } },
      ],
    })
    const candidate = result.results.find((item) => item.id === 'endgame-strong')
    expect(candidate?.activation?.endgameBookMoves).toBe(0)
    expect(candidate?.effectObserved).toBe(false)
    expect(candidate?.beatsBaseline).toBe(false)
  })

  it('自动写回支持配对差值、最小局数与最小提升门槛', () => {
    const paired = (
      id: string,
      deltaLower: number,
      extra: Record<string, unknown> = {},
    ) => ({
      id,
      tuning: { ...DEFAULT_AI_TUNING, openingWeight: 1.35 },
      games: 30,
      wins: 10,
      losses: 8,
      draws: 12,
      truncated: 0,
      score: 0.55,
      scoreDelta: deltaLower + 0.03,
      deltaLower,
      effectObserved: true,
      avgMoves: 100,
      avgDurationMs: 10,
      ...extra,
    })
    const baseline = paired('baseline', 0)
    const best = paired('opening-strong', 0.02)
    const makeResult = (candidate: ReturnType<typeof paired>): OfflineTuningResult => ({
      seed: 1,
      gamesPerCandidate: 30,
      difficulty: 'heuristic',
      visibility: 'dark',
      results: [candidate, baseline],
      best: candidate,
    })
    expect(decideAutoApply(makeResult(best)).apply).toBe(true)
    expect(decideAutoApply(makeResult(best), { minGames: 40 }).apply).toBe(false)
    expect(decideAutoApply(makeResult(best), { minDelta: 0.05 }).apply).toBe(false)
    expect(decideAutoApply(makeResult(paired('opening-strong', -0.01))).apply).toBe(false)
    expect(
      decideAutoApply(makeResult(paired('opening-strong', 0.02, { effectObserved: false }))).apply,
    ).toBe(false)
  })
})
