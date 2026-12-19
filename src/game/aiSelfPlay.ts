import { chooseAiMove } from './ai.ts'
import { createAiGameLayouts } from './aiLayout.ts'
import { DEFAULT_AI_TUNING, resolveTuning, type AiTuning } from './aiTuning.ts'
import { applyMove, createGame } from './engine.ts'
import { mulberry32 } from './setup.ts'
import type {
  AiDifficulty,
  MoveRecord,
  Seat,
  Team,
  VisibilityMode,
} from './types.ts'

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export interface SelfPlayGameOptions {
  seed: number
  difficulty?: AiDifficulty
  visibility?: VisibilityMode
  timeBudgetMs?: number
  maxMoves?: number
  // 固定迭代次数预算：用于让搜索参数对比不受机器耗时波动影响
  fixedIterations?: number
  // 全部座位共用一组权重
  tuning?: Partial<AiTuning>
  // 按座位分别指定权重，用于“候选权重 vs 默认权重”的对抗评估
  tuningForSeat?: (seat: Seat) => Partial<AiTuning> | undefined
}

export interface SelfPlayGameResult {
  seed: number
  winner: Team | 'draw' | null
  truncated: boolean
  moves: number
  durationMs: number
}

/**
 * 离线自对弈：四个座位均由单机 AI 决策，不使用界面与 Worker，
 * 使用确定性随机种子保证同一配置可复现。
 */
export const playSelfPlayGame = (options: SelfPlayGameOptions): SelfPlayGameResult => {
  const seed = options.seed >>> 0
  const difficulty: AiDifficulty = options.difficulty ?? 'heuristic'
  const visibility: VisibilityMode = options.visibility ?? 'dark'
  const maxMoves = options.maxMoves ?? 240
  const layouts = createAiGameLayouts(mulberry32(seed))
  let game = createGame(layouts)
  const records: MoveRecord[] = []
  const moveRng = mulberry32((seed ^ 0x9e3779b9) >>> 0)
  const start = now()
  const fixedIterations = options.fixedIterations

  while (game.winner === null && game.moveCount < maxMoves) {
    const rawTuning = options.tuningForSeat
      ? options.tuningForSeat(game.turn)
      : options.tuning
    const tuning =
      fixedIterations !== undefined
        ? { ...rawTuning, mctsMaxIterations: fixedIterations }
        : rawTuning
    const move = chooseAiMove(game, game.turn, visibility, {
      difficulty,
      rng: moveRng,
      records,
      // 固定迭代预算时给足时间上限，让迭代次数而不是机器速度决定搜索量
      timeBudgetMs:
        options.timeBudgetMs ?? (fixedIterations !== undefined ? 3000 : 800),
      tuning,
    })
    if (!move) break
    const result = applyMove(game, move)
    records.push(result.record)
    game = result.state
  }

  return {
    seed,
    winner: game.winner,
    truncated: game.winner === null,
    moves: game.moveCount,
    durationMs: now() - start,
  }
}

export interface OfflineTuningCandidate {
  id: string
  tuning: Partial<AiTuning>
}

export interface OfflineTuningOptions {
  seed?: number
  gamesPerCandidate?: number
  difficulty?: AiDifficulty
  visibility?: VisibilityMode
  timeBudgetMs?: number
  maxMoves?: number
  fixedIterations?: number
  confidenceZ?: number
  candidates?: OfflineTuningCandidate[]
}

export interface OfflineCandidateResult {
  id: string
  tuning: AiTuning
  games: number
  wins: number
  losses: number
  draws: number
  truncated: number
  score: number
  // 置信区间下界与基准对比结果；旧候选数据或测试夹具可省略
  scoreLower?: number
  beatsBaseline?: boolean
  avgMoves: number
  avgDurationMs: number
}

export interface OfflineTuningResult {
  seed: number
  gamesPerCandidate: number
  difficulty: AiDifficulty
  visibility: VisibilityMode
  results: OfflineCandidateResult[]
  best: OfflineCandidateResult
  recommended?: OfflineCandidateResult
}

export interface AutoApplyDecision {
  apply: boolean
  tuning: AiTuning
  candidateId: string
  reason: string
}

/**
 * 自动写回判定：只有最佳候选严格优于 baseline（且置信下界超过基准，若已计算）
 * 才接受；基线本身或同分候选不会覆盖默认参数。
 */
export const decideAutoApply = (result: OfflineTuningResult): AutoApplyDecision => {
  const { best } = result
  const baseline = result.results.find((item) => item.id === 'baseline')
  const base = baseline && baseline.id !== best.id ? baseline : undefined
  const baselineScore = base?.score ?? 0.5
  if (best.id === 'baseline') {
    return {
      apply: false,
      tuning: best.tuning,
      candidateId: best.id,
      reason: '最佳候选为 baseline，无需修改默认参数',
    }
  }
  const confidenceOk = best.scoreLower === undefined || best.scoreLower > baselineScore
  if (best.score > baselineScore && confidenceOk) {
    return {
      apply: true,
      tuning: best.tuning,
      candidateId: best.id,
      reason: '候选配置严格优于 baseline',
    }
  }
  return {
    apply: false,
    tuning: best.tuning,
    candidateId: best.id,
    reason: '候选提升未超过基准或置信度门槛',
  }
}

// 默认候选：对比知识库 / 战术权重与残局搜索参数
export const DEFAULT_TUNING_CANDIDATES: OfflineTuningCandidate[] = [
  { id: 'baseline', tuning: {} },
  { id: 'opening-strong', tuning: { openingWeight: 1.35 } },
  { id: 'opening-light', tuning: { openingWeight: 0.75 } },
  { id: 'endgame-strong', tuning: { endgameKnowledgeWeight: 1.4 } },
  { id: 'endgame-light', tuning: { endgameKnowledgeWeight: 0.65 } },
  { id: 'knowledge-balanced', tuning: { openingWeight: 1.15, endgameKnowledgeWeight: 1.2 } },
  { id: 'tactical-strong', tuning: { tacticalWeight: 1.25 } },
  { id: 'style-light', tuning: { styleWeight: 0.75 } },
  {
    id: 'search-deep-endgame',
    tuning: { endgameSearchMaxPieces: 12, quiescenceEndgameDepth: 8 },
  },
]

const DEFAULT_TEAM: Record<Seat, Team> = { 0: 0, 1: 1, 2: 0, 3: 1 }

/**
 * 评估单个候选权重：候选方与默认权重方对抗，
 * 奇偶局交换阵营，并使用同一组种子做配对比较，降低座位与先手偏差。
 */
export const evaluateTuningCandidate = (
  candidate: OfflineTuningCandidate,
  options: OfflineTuningOptions = {},
): OfflineCandidateResult => {
  const seedBase = options.seed ?? 1
  const games = Math.max(1, options.gamesPerCandidate ?? 2)
  const difficulty: AiDifficulty = options.difficulty ?? 'heuristic'
  const visibility: VisibilityMode = options.visibility ?? 'dark'
  const confidenceZ = options.confidenceZ ?? 1.96
  const candidateTuning = resolveTuning(candidate.tuning)
  let wins = 0
  let losses = 0
  let draws = 0
  let truncated = 0
  let totalMoves = 0
  let totalDurationMs = 0
  let outcomeSum = 0
  let outcomeSquareSum = 0

  for (let index = 0; index < games; index += 1) {
    const candidateTeam: Team = index % 2 === 0 ? 0 : 1
    const result = playSelfPlayGame({
      seed: seedBase + index,
      difficulty,
      visibility,
      timeBudgetMs: options.timeBudgetMs ?? 800,
      maxMoves: options.maxMoves ?? 240,
      fixedIterations: options.fixedIterations,
      tuningForSeat: (seat) =>
        DEFAULT_TEAM[seat] === candidateTeam ? candidateTuning : DEFAULT_AI_TUNING,
    })
    let outcome = 0.5
    if (result.truncated) truncated += 1
    if (result.winner === candidateTeam) {
      wins += 1
      outcome = 1
    } else if (result.winner === null || result.winner === 'draw') {
      draws += 1
    } else {
      losses += 1
      outcome = 0
    }
    outcomeSum += outcome
    outcomeSquareSum += outcome * outcome
    totalMoves += result.moves
    totalDurationMs += result.durationMs
  }

  const score = games > 0 ? outcomeSum / games : 0
  const variance =
    games > 1 ? Math.max(0, (outcomeSquareSum - (outcomeSum * outcomeSum) / games) / (games - 1)) : 0.25
  const standardError = Math.sqrt(variance / games)
  const scoreLower = Math.max(0, Math.min(1, score - confidenceZ * standardError))

  return {
    id: candidate.id,
    tuning: candidateTuning,
    games,
    wins,
    losses,
    draws,
    truncated,
    score,
    scoreLower,
    beatsBaseline: false,
    avgMoves: totalMoves / games,
    avgDurationMs: totalDurationMs / games,
  }
}

export const runOfflineTuning = (
  options: OfflineTuningOptions = {},
): OfflineTuningResult => {
  const candidates = options.candidates ?? DEFAULT_TUNING_CANDIDATES
  const gamesPerCandidate = Math.max(1, options.gamesPerCandidate ?? 2)
  // 所有候选使用同一组对局种子，便于横向比较
  const rawResults = candidates
    .map((candidate) =>
      evaluateTuningCandidate(candidate, {
        ...options,
        gamesPerCandidate,
      }),
    )
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  const baseline = rawResults.find((item) => item.id === 'baseline')
  const baselineScore = baseline?.score ?? 0.5
  const results = rawResults.map((item) => ({
    ...item,
    beatsBaseline:
      item.id !== 'baseline' &&
      item.score > baselineScore &&
      (item.scoreLower ?? item.score) > baselineScore,
  }))
  const best = results[0]
  const recommended =
    results.find((item) => item.beatsBaseline) ?? baseline ?? best
  return {
    seed: options.seed ?? 1,
    gamesPerCandidate,
    difficulty: options.difficulty ?? 'heuristic',
    visibility: options.visibility ?? 'dark',
    results,
    best,
    recommended,
  }
}
