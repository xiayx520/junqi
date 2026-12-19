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
  const difficulty: AiDifficulty = options.difficulty ?? 'mcts'
  const visibility: VisibilityMode = options.visibility ?? 'dark'
  const maxMoves = options.maxMoves ?? 240
  const layouts = createAiGameLayouts(mulberry32(seed))
  let game = createGame(layouts)
  const records: MoveRecord[] = []
  const moveRng = mulberry32((seed ^ 0x9e3779b9) >>> 0)
  const start = now()

  while (game.winner === null && game.moveCount < maxMoves) {
    const tuning = options.tuningForSeat
      ? options.tuningForSeat(game.turn)
      : options.tuning
    const move = chooseAiMove(game, game.turn, visibility, {
      difficulty,
      rng: moveRng,
      records,
      timeBudgetMs: options.timeBudgetMs ?? 1600,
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
}

// 默认候选：对比开局 / 残局知识库权重强弱与标准权重
export const DEFAULT_TUNING_CANDIDATES: OfflineTuningCandidate[] = [
  { id: 'baseline', tuning: {} },
  { id: 'opening-strong', tuning: { openingWeight: 1.35 } },
  { id: 'opening-light', tuning: { openingWeight: 0.75 } },
  { id: 'endgame-strong', tuning: { endgameKnowledgeWeight: 1.4 } },
  { id: 'endgame-light', tuning: { endgameKnowledgeWeight: 0.65 } },
  { id: 'knowledge-balanced', tuning: { openingWeight: 1.15, endgameKnowledgeWeight: 1.2 } },
]

const DEFAULT_TEAM: Record<Seat, Team> = { 0: 0, 1: 1, 2: 0, 3: 1 }

/**
 * 评估单个候选权重：候选方与默认权重方对抗，
 * 奇偶局交换阵营，降低座位与先手偏差。
 */
export const evaluateTuningCandidate = (
  candidate: OfflineTuningCandidate,
  options: OfflineTuningOptions = {},
): OfflineCandidateResult => {
  const seedBase = options.seed ?? 1
  const games = Math.max(1, options.gamesPerCandidate ?? 2)
  const difficulty: AiDifficulty = options.difficulty ?? 'mcts'
  const visibility: VisibilityMode = options.visibility ?? 'dark'
  const candidateTuning = resolveTuning(candidate.tuning)
  let wins = 0
  let losses = 0
  let draws = 0
  let truncated = 0
  let totalMoves = 0
  let totalDurationMs = 0

  for (let index = 0; index < games; index += 1) {
    const candidateTeam: Team = index % 2 === 0 ? 0 : 1
    const result = playSelfPlayGame({
      seed: seedBase + index,
      difficulty,
      visibility,
      timeBudgetMs: options.timeBudgetMs ?? 1600,
      maxMoves: options.maxMoves ?? 240,
      tuningForSeat: (seat) =>
        DEFAULT_TEAM[seat] === candidateTeam ? candidateTuning : DEFAULT_AI_TUNING,
    })
    if (result.truncated) truncated += 1
    if (result.winner === candidateTeam) wins += 1
    else if (result.winner === null || result.winner === 'draw') draws += 1
    else losses += 1
    totalMoves += result.moves
    totalDurationMs += result.durationMs
  }

  return {
    id: candidate.id,
    tuning: candidateTuning,
    games,
    wins,
    losses,
    draws,
    truncated,
    score: games > 0 ? (wins + draws * 0.5) / games : 0,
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
  const results = candidates
    .map((candidate) =>
      evaluateTuningCandidate(candidate, {
        ...options,
        gamesPerCandidate,
      }),
    )
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return {
    seed: options.seed ?? 1,
    gamesPerCandidate,
    difficulty: options.difficulty ?? 'mcts',
    visibility: options.visibility ?? 'dark',
    results,
    best: results[0],
  }
}

export interface AutoApplyDecision {
  apply: boolean
  reason: string
  tuning: AiTuning
}

// 自动写回判定：只有候选权重严格优于 baseline 时才应用，避免噪声或无效写回
export const decideAutoApply = (result: OfflineTuningResult): AutoApplyDecision => {
  const baseline = result.results.find((item) => item.id === 'baseline')
  const best = result.best
  if (!best) {
    return { apply: false, reason: '没有可应用的候选结果', tuning: DEFAULT_AI_TUNING }
  }
  if (best.id === 'baseline') {
    return { apply: false, reason: '最优候选为 baseline，保持当前参数', tuning: DEFAULT_AI_TUNING }
  }
  if (baseline && best.score <= baseline.score) {
    return {
      apply: false,
      reason: `最优候选 ${best.id} 得分 ${best.score.toFixed(2)} 未超过 baseline ${baseline.score.toFixed(2)}，保持当前参数`,
      tuning: DEFAULT_AI_TUNING,
    }
  }
  const comparison = baseline ? `（baseline ${baseline.score.toFixed(2)}）` : ''
  return {
    apply: true,
    reason: `最优候选 ${best.id} 得分 ${best.score.toFixed(2)}${comparison}，自动写回参数`,
    tuning: best.tuning,
  }
}
