import { chooseAiMove, type AiMoveTrace } from './ai.ts'
import { buildBelief, type LayoutPriorMode } from './aiBelief.ts'
import {
  engineerTargetApproachBonus,
  estimateTarget,
  offenseObjectiveBonus,
} from './aiTactics.ts'
import { AI_LAYOUT_SEATS, createAiGameLayouts } from './aiLayout.ts'
import { OPENING_PLIES } from './aiBook.ts'
import { isEndgame } from './aiEndgame.ts'
import { PIECE_VALUE } from './aiEval.ts'
import { DEFAULT_AI_TUNING, resolveTuning, type AiTuning } from './aiTuning.ts'
import { applyMove, createGame } from './engine.ts'
import { teamOf } from './pieces.ts'
import { mulberry32 } from './setup.ts'
import type {
  AiDifficulty,
  MoveRecord,
  Seat,
  Team,
  VisibilityMode,
} from './types.ts'

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export type TruncationScoring = 'draw' | 'material'
// 截断时按子力差折算得分的尺度：差值 60 分约对应 73% 胜率
const MATERIAL_SCORE_SCALE = 60

export interface ActivationStats {
  openingBookMoves: number
  endgameBookMoves: number
  endgameSearchMoves: number
  flagConversionMoves: number
  heuristicMoves: number
  shallowMoves: number
  mctsMoves: number
  randomMoves: number
}

export const emptyActivation = (): ActivationStats => ({
  openingBookMoves: 0,
  endgameBookMoves: 0,
  endgameSearchMoves: 0,
  flagConversionMoves: 0,
  heuristicMoves: 0,
  shallowMoves: 0,
  mctsMoves: 0,
  randomMoves: 0,
})

const addActivation = (target: ActivationStats, source: ActivationStats): void => {
  target.openingBookMoves += source.openingBookMoves
  target.endgameBookMoves += source.endgameBookMoves
  target.endgameSearchMoves += source.endgameSearchMoves
  target.flagConversionMoves += source.flagConversionMoves
  target.heuristicMoves += source.heuristicMoves
  target.shallowMoves += source.shallowMoves
  target.mctsMoves += source.mctsMoves
  target.randomMoves += source.randomMoves
}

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
  // 自对弈使用单机 AI 阵型，默认启用规则化布局先验
  layoutPrior?: LayoutPriorMode
  layoutPriorSeats?: readonly Seat[]
  // 按座位分别指定权重，用于“候选权重 vs 默认权重”的对抗评估
  tuningForSeat?: (seat: Seat) => Partial<AiTuning> | undefined
}

export interface TeamPlayMetrics {
  flagWin: number
  flagWinMoves: number
  engineerMoves: number
  engineerAttacks: number
  engineerAttacksOnMine: number
  engineerAttacksSuspectedMine: number
  engineerAttacksSuspectedMineHits: number
  engineerAttacksOnBomb: number
  engineerAttacksSuspectedBomb: number
  engineerAttacksSuspectedBombWrong: number
  engineerEmptyMoves: number
  engineerGoalMoves: number
  engineerIdleMoves: number
}

const emptyTeamPlayMetrics = (): TeamPlayMetrics => ({
  flagWin: 0,
  flagWinMoves: 0,
  engineerMoves: 0,
  engineerAttacks: 0,
  engineerAttacksOnMine: 0,
  engineerAttacksSuspectedMine: 0,
  engineerAttacksSuspectedMineHits: 0,
  engineerAttacksOnBomb: 0,
  engineerAttacksSuspectedBomb: 0,
  engineerAttacksSuspectedBombWrong: 0,
  engineerEmptyMoves: 0,
  engineerGoalMoves: 0,
  engineerIdleMoves: 0,
})

export interface SelfPlayGameResult {
  seed: number
  winner: Team | 'draw' | null
  truncated: boolean
  moves: number
  durationMs: number
  // 终局双方子力（军旗不计分），用于截断时按子力优势折算结果
  teamMaterial: [number, number]
  // 分队伍统计进攻夺旗与工兵行为，供离线调参报告使用
  teamMetrics: [TeamPlayMetrics, TeamPlayMetrics]
  activation: ActivationStats
}

const materialOutcome = (diff: number): number =>
  0.5 + 0.5 * Math.tanh(diff / MATERIAL_SCORE_SCALE)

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
  const activation = emptyActivation()
  const teamMetrics: [TeamPlayMetrics, TeamPlayMetrics] = [
    emptyTeamPlayMetrics(),
    emptyTeamPlayMetrics(),
  ]
  let lastRecord: MoveRecord | null = null

  while (game.winner === null && game.moveCount < maxMoves) {
    const rawTuning = options.tuningForSeat
      ? options.tuningForSeat(game.turn)
      : options.tuning
    const seatTuning = resolveTuning(rawTuning)
    const tuning =
      fixedIterations !== undefined
        ? { ...seatTuning, mctsMaxIterations: fixedIterations }
        : seatTuning

    const pieceCount = Object.values(game.board).filter(Boolean).length
    const endgameState = isEndgame(game, seatTuning)
    const endgameSearchState = pieceCount <= seatTuning.endgameSearchMaxPieces
    if (difficulty === 'random') {
      activation.randomMoves += 1
    } else {
      if (endgameSearchState) {
        activation.endgameSearchMoves += 1
      } else if (endgameState) {
        activation.endgameBookMoves += 1
      }
      if (!endgameState && !endgameSearchState && game.moveCount < OPENING_PLIES) {
        activation.openingBookMoves += 1
      }
      if (difficulty === 'heuristic') activation.heuristicMoves += 1
      else if (difficulty === 'search') activation.shallowMoves += 1
      else if (difficulty === 'mcts') activation.mctsMoves += 1
    }

    const trace: AiMoveTrace = { flagConversionMoves: 0 }
    const move = chooseAiMove(game, game.turn, visibility, {
      difficulty,
      rng: moveRng,
      records,
      layoutPrior: options.layoutPrior ?? 'ai',
      layoutPriorSeats: options.layoutPriorSeats ?? AI_LAYOUT_SEATS,
      // 固定迭代预算时不再受时间上限截断（主要针对 MCTS 搜索）
      timeBudgetMs:
        fixedIterations !== undefined && difficulty === 'mcts'
          ? Number.POSITIVE_INFINITY
          : options.timeBudgetMs ?? (fixedIterations !== undefined ? 3000 : 800),
      tuning,
      trace,
    })
    activation.flagConversionMoves += trace.flagConversionMoves
    if (!move) break
    // 工兵行为统计：只在实际走子前读取当前可见局面与信念，不改变 AI 决策
    const movingPiece = game.board[move.from]
    if (movingPiece?.type === 'engineer') {
      const movingTeam = game.teams?.[movingPiece.owner] ?? teamOf(movingPiece.owner)
      const stats = teamMetrics[movingTeam]
      stats.engineerMoves += 1
      const belief = buildBelief(game, movingPiece.owner, visibility, [], records, {
        layoutPrior: options.layoutPrior ?? 'ai',
        layoutPriorSeats: options.layoutPriorSeats ?? AI_LAYOUT_SEATS,
      })
      const targetPiece = game.board[move.to]
      if (targetPiece) {
        stats.engineerAttacks += 1
        if (targetPiece.type === 'mine') stats.engineerAttacksOnMine += 1
        if (targetPiece.type === 'bomb') stats.engineerAttacksOnBomb += 1
        const estimate = estimateTarget(game, move, belief)
        if (estimate && estimate.mineProbability >= 0.3) {
          stats.engineerAttacksSuspectedMine += 1
          if (targetPiece.type === 'mine') stats.engineerAttacksSuspectedMineHits += 1
        }
        if (estimate && estimate.bombProbability >= 0.3) {
          stats.engineerAttacksSuspectedBomb += 1
          if (targetPiece.type !== 'bomb') stats.engineerAttacksSuspectedBombWrong += 1
        }
      } else {
        stats.engineerEmptyMoves += 1
        const advancingTarget =
          engineerTargetApproachBonus(game, movingPiece.owner, move, belief) > 0
        const advancingFlag =
          offenseObjectiveBonus(game, movingPiece.owner, move, belief, records) > 0
        if (advancingTarget || advancingFlag) {
          stats.engineerGoalMoves += 1
        } else {
          stats.engineerIdleMoves += 1
        }
      }
    }
    const result = applyMove(game, move)
    records.push(result.record)
    lastRecord = result.record
    game = result.state
  }

  if ((game.winner === 0 || game.winner === 1) && lastRecord) {
    const flagCapture =
      lastRecord.outcome === 'flagCaptured' ||
      (lastRecord.outcome === 'bothDie' && lastRecord.capturedType === 'flag')
    if (flagCapture) {
      teamMetrics[game.winner].flagWin = 1
      teamMetrics[game.winner].flagWinMoves = game.moveCount
    }
  }

  const teamMaterial: [number, number] = [0, 0]
  for (const piece of Object.values(game.board)) {
    if (!piece) continue
    const team = game.teams?.[piece.owner] ?? teamOf(piece.owner)
    teamMaterial[team] += PIECE_VALUE[piece.type]
  }

  return {
    seed,
    winner: game.winner,
    truncated: game.winner === null,
    moves: game.moveCount,
    durationMs: now() - start,
    teamMaterial,
    teamMetrics,
    activation,
  }
}

export interface OfflineTuningCandidate {
  id: string
  tuning: Partial<AiTuning>
}

export interface OfflineTuningProgress {
  candidateId: string
  game: number
  games: number
  moves: number
  durationMs: number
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
  truncationScoring?: TruncationScoring
  minDelta?: number
  candidates?: OfflineTuningCandidate[]
  onProgress?: (progress: OfflineTuningProgress) => void
}

export interface CandidateEvaluationContext {
  baselineOutcomes?: number[]
}

export interface SelfPlayAttackMetrics {
  flagWins: number
  flagWinRate: number
  avgFlagWinMoves: number
  engineerMoves: number
  engineerAttacks: number
  engineerAttacksOnMine: number
  engineerAttacksSuspectedMine: number
  engineerAttacksSuspectedMineHits: number
  engineerAttacksOnBomb: number
  engineerAttacksSuspectedBomb: number
  engineerAttacksSuspectedBombWrong: number
  engineerEmptyMoves: number
  engineerGoalMoves: number
  engineerIdleMoves: number
  // 工兵全部走子中，没有朝分配目标推进的无吃子空走占比
  engineerIdleRate: number
  // 工兵全部走子中，朝分配目标推进的占比
  engineerGoalRate: number
  // 工兵全部攻击中排雷占比
  engineerMineRate: number
  // 高疑似地雷攻击中实际命中地雷的比例
  engineerSuspectedMineHitRate: number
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
  // 兼容旧夹具：候选自身得分置信下界
  scoreLower?: number
  // 配对差值：候选同种子、同阵营结果减去 baseline 同种子结果
  scoreDelta?: number
  deltaLower?: number
  beatsBaseline?: boolean
  effectObserved?: boolean
  activation?: ActivationStats
  truncatedRate?: number
  avgMaterialDiff?: number
  // 进攻与工兵行为指标（按候选方队伍统计）
  attackMetrics?: SelfPlayAttackMetrics
  avgMoves: number
  avgDurationMs: number
}

export interface OfflineTuningResult {
  seed: number
  gamesPerCandidate: number
  difficulty: AiDifficulty
  visibility: VisibilityMode
  truncationScoring?: TruncationScoring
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

const FEATURE_ACTIVATION: Partial<
  Record<keyof AiTuning, Array<keyof ActivationStats>>
> = {
  openingWeight: ['openingBookMoves'],
  endgameKnowledgeWeight: ['endgameBookMoves'],
  endgameKnowledgeMaxMovablePieces: ['endgameBookMoves'],
  tacticalWeight: ['heuristicMoves', 'shallowMoves', 'mctsMoves'],
  styleWeight: ['heuristicMoves', 'shallowMoves', 'mctsMoves'],
  campValueWeight: ['heuristicMoves', 'shallowMoves', 'mctsMoves', 'endgameSearchMoves'],
  flagDefenseWeight: ['heuristicMoves', 'shallowMoves', 'mctsMoves', 'endgameSearchMoves'],
  attackObjectiveWeight: ['heuristicMoves', 'shallowMoves', 'mctsMoves', 'endgameSearchMoves'],
  positionWeight: ['heuristicMoves', 'shallowMoves', 'mctsMoves', 'endgameSearchMoves'],
  rootEvalPriorWeight: ['mctsMoves', 'endgameSearchMoves'],
  rootThreatWeight: ['heuristicMoves', 'shallowMoves', 'mctsMoves', 'endgameSearchMoves'],
  endgameSearchMaxPieces: ['endgameSearchMoves'],
  endgameHeuristicSamples: ['endgameBookMoves'],
  endgameShallowSamples: ['endgameBookMoves'],
  endgameShallowTopMoves: ['endgameBookMoves'],
  endgameShallowReplies: ['endgameBookMoves'],
  quiescenceDepth: ['mctsMoves', 'endgameSearchMoves'],
  quiescenceEndgameDepth: ['mctsMoves', 'endgameSearchMoves'],
  mctsC: ['mctsMoves'],
  mctsDepth: ['mctsMoves'],
  mctsEndgameDepth: ['mctsMoves'],
  mctsWorlds: ['mctsMoves'],
  mctsEndgameWorlds: ['mctsMoves'],
  mctsMaxIterations: ['mctsMoves'],
}

const observedEffect = (
  overrides: Partial<AiTuning>,
  activation: ActivationStats,
): boolean => {
  const keys = Object.keys(overrides) as Array<keyof AiTuning>
  if (keys.length === 0) return true
  return keys.some((key) => {
    const activations = FEATURE_ACTIVATION[key] ?? []
    return activations.some((field) => activation[field] > 0)
  })
}

/**
 * 自动写回判定：优先使用配对差值置信下界（deltaLower > 0），
 * 兼容只有 score / scoreLower 的旧候选数据；基线本身或未生效候选不会覆盖默认参数。
 */
export const decideAutoApply = (
  result: OfflineTuningResult,
  options: { minGames?: number; minDelta?: number } = {},
): AutoApplyDecision => {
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
  if (best.effectObserved === false) {
    return {
      apply: false,
      tuning: best.tuning,
      candidateId: best.id,
      reason: '候选参数在本次对局中未触发相关逻辑',
    }
  }
  const minGames = options.minGames ?? 1
  if (best.games < minGames) {
    return {
      apply: false,
      tuning: best.tuning,
      candidateId: best.id,
      reason: `候选对局数 ${best.games} 少于最小门槛 ${minGames}`,
    }
  }
  const hasPaired =
    typeof best.deltaLower === 'number' || typeof best.scoreDelta === 'number'
  if (hasPaired) {
    const minDelta = options.minDelta ?? 0
    const delta = best.scoreDelta ?? best.deltaLower ?? 0
    const deltaLower = best.deltaLower ?? delta
    if (delta > minDelta && deltaLower > 0) {
      return {
        apply: true,
        tuning: best.tuning,
        candidateId: best.id,
        reason: '候选配对差值置信下界高于 baseline',
      }
    }
    return {
      apply: false,
      tuning: best.tuning,
      candidateId: best.id,
      reason: '候选配对差值未达到置信度或最小提升门槛',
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
  { id: 'endgame-mobile-10', tuning: { endgameKnowledgeMaxMovablePieces: 10 } },
  { id: 'endgame-mobile-13', tuning: { endgameKnowledgeMaxMovablePieces: 13 } },
  { id: 'endgame-mobile-16', tuning: { endgameKnowledgeMaxMovablePieces: 16 } },
  { id: 'endgame-mobile-24', tuning: { endgameKnowledgeMaxMovablePieces: 24 } },
  { id: 'knowledge-balanced', tuning: { openingWeight: 1.15, endgameKnowledgeWeight: 1.2 } },
  { id: 'tactical-strong', tuning: { tacticalWeight: 1.25 } },
  { id: 'style-light', tuning: { styleWeight: 0.75 } },
  { id: 'camp-strong', tuning: { campValueWeight: 1.35 } },
  { id: 'flag-defense-strong', tuning: { flagDefenseWeight: 1.3 } },
  { id: 'attack-strong', tuning: { attackObjectiveWeight: 1.35 } },
  { id: 'position-strong', tuning: { positionWeight: 1.3 } },
  { id: 'root-eval-mid', tuning: { rootEvalPriorWeight: 0.45 } },
  {
    id: 'search-deep-endgame',
    tuning: { endgameSearchMaxPieces: 16, quiescenceEndgameDepth: 8 },
  },
  { id: 'mcts-wide', tuning: { mctsWorlds: 12, mctsEndgameWorlds: 16 } },
  { id: 'mcts-deep', tuning: { mctsDepth: 7, mctsEndgameDepth: 9 } },
  { id: 'mcts-explore', tuning: { mctsC: 100 } },
]

const DEFAULT_TEAM: Record<Seat, Team> = { 0: 0, 1: 1, 2: 0, 3: 1 }

interface SeriesResult {
  outcomes: number[]
  wins: number
  losses: number
  draws: number
  truncated: number
  totalMoves: number
  totalDurationMs: number
  materialDiffSum: number
  activation: ActivationStats
  teamMetrics: TeamPlayMetrics
}

// 每候选局数必须为正整数；0 / 负数 / 小数 / NaN 直接报错，避免与 CLI 校验口径不一致
export const resolvePositiveGames = (value: number | undefined, fallback = 2): number => {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`每候选局数必须为正整数，收到 ${String(value)}`)
  }
  return value
}

const simulateSeries = (
  candidate: OfflineTuningCandidate,
  options: OfflineTuningOptions,
): SeriesResult => {
  const seedBase = options.seed ?? 1
  const games = resolvePositiveGames(options.gamesPerCandidate)
  const difficulty: AiDifficulty = options.difficulty ?? 'heuristic'
  const visibility: VisibilityMode = options.visibility ?? 'dark'
  const truncationScoring: TruncationScoring = options.truncationScoring ?? 'draw'
  const candidateTuning = resolveTuning(candidate.tuning)
  const outcomes: number[] = []
  const activation = emptyActivation()
  let wins = 0
  let losses = 0
  let draws = 0
  let truncated = 0
  let totalMoves = 0
  let totalDurationMs = 0
  let materialDiffSum = 0
  const teamMetrics = emptyTeamPlayMetrics()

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
    const otherTeam: Team = candidateTeam === 0 ? 1 : 0
    const materialDiff = result.teamMaterial[candidateTeam] - result.teamMaterial[otherTeam]
    materialDiffSum += materialDiff
    const gameMetrics = result.teamMetrics[candidateTeam]
    teamMetrics.flagWin += gameMetrics.flagWin
    teamMetrics.flagWinMoves += gameMetrics.flagWinMoves
    teamMetrics.engineerMoves += gameMetrics.engineerMoves
    teamMetrics.engineerAttacks += gameMetrics.engineerAttacks
    teamMetrics.engineerAttacksOnMine += gameMetrics.engineerAttacksOnMine
    teamMetrics.engineerAttacksSuspectedMine += gameMetrics.engineerAttacksSuspectedMine
    teamMetrics.engineerAttacksSuspectedMineHits += gameMetrics.engineerAttacksSuspectedMineHits
    teamMetrics.engineerAttacksOnBomb += gameMetrics.engineerAttacksOnBomb
    teamMetrics.engineerAttacksSuspectedBomb += gameMetrics.engineerAttacksSuspectedBomb
    teamMetrics.engineerAttacksSuspectedBombWrong += gameMetrics.engineerAttacksSuspectedBombWrong
    teamMetrics.engineerEmptyMoves += gameMetrics.engineerEmptyMoves
    teamMetrics.engineerGoalMoves += gameMetrics.engineerGoalMoves
    teamMetrics.engineerIdleMoves += gameMetrics.engineerIdleMoves
    addActivation(activation, result.activation)

    let outcome = 0.5
    if (result.truncated) truncated += 1
    if (result.winner === candidateTeam) {
      wins += 1
      outcome = 1
    } else if (result.winner === null || result.winner === 'draw') {
      draws += 1
      outcome =
        result.truncated && truncationScoring === 'material'
          ? materialOutcome(materialDiff)
          : 0.5
    } else {
      losses += 1
      outcome = 0
    }
    outcomes.push(outcome)
    totalMoves += result.moves
    totalDurationMs += result.durationMs
    options.onProgress?.({
      candidateId: candidate.id,
      game: index + 1,
      games,
      moves: result.moves,
      durationMs: result.durationMs,
    })
  }

  return {
    outcomes,
    wins,
    losses,
    draws,
    truncated,
    totalMoves,
    totalDurationMs,
    materialDiffSum,
    activation,
    teamMetrics,
  }
}

const sampleVariance = (values: number[]): number => {
  if (values.length <= 1) return 0.25
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const squares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0)
  return Math.max(0, squares / (values.length - 1))
}

const buildCandidateResult = (
  candidate: OfflineTuningCandidate,
  series: SeriesResult,
  baselineOutcomes: number[],
  options: OfflineTuningOptions,
): OfflineCandidateResult => {
  const games = series.outcomes.length
  const confidenceZ = options.confidenceZ ?? 1.96
  const minDelta = options.minDelta ?? 0
  const score =
    games > 0 ? series.outcomes.reduce((sum, value) => sum + value, 0) / games : 0
  const standardError = Math.sqrt(sampleVariance(series.outcomes) / games)
  const scoreLower = Math.max(0, Math.min(1, score - confidenceZ * standardError))
  const diffs = series.outcomes.map(
    (outcome, index) => outcome - (baselineOutcomes[index] ?? 0.5),
  )
  const scoreDelta = diffs.reduce((sum, value) => sum + value, 0) / Math.max(1, diffs.length)
  const deltaSe = Math.sqrt(sampleVariance(diffs) / Math.max(1, diffs.length))
  const deltaLower = scoreDelta - confidenceZ * deltaSe
  const effectObserved = observedEffect(candidate.tuning, series.activation)
  const beatsBaseline =
    candidate.id !== 'baseline' &&
    effectObserved &&
    deltaLower > minDelta

  return {
    id: candidate.id,
    tuning: resolveTuning(candidate.tuning),
    games,
    wins: series.wins,
    losses: series.losses,
    draws: series.draws,
    truncated: series.truncated,
    score,
    scoreLower,
    scoreDelta,
    deltaLower,
    beatsBaseline,
    effectObserved,
    activation: series.activation,
    truncatedRate: games > 0 ? series.truncated / games : 0,
    avgMaterialDiff: games > 0 ? series.materialDiffSum / games : 0,
    attackMetrics: {
      flagWins: series.teamMetrics.flagWin,
      flagWinRate: games > 0 ? series.teamMetrics.flagWin / games : 0,
      avgFlagWinMoves:
        series.teamMetrics.flagWin > 0
          ? series.teamMetrics.flagWinMoves / series.teamMetrics.flagWin
          : 0,
      engineerMoves: series.teamMetrics.engineerMoves,
      engineerAttacks: series.teamMetrics.engineerAttacks,
      engineerAttacksOnMine: series.teamMetrics.engineerAttacksOnMine,
      engineerAttacksSuspectedMine: series.teamMetrics.engineerAttacksSuspectedMine,
      engineerAttacksSuspectedMineHits: series.teamMetrics.engineerAttacksSuspectedMineHits,
      engineerAttacksOnBomb: series.teamMetrics.engineerAttacksOnBomb,
      engineerAttacksSuspectedBomb: series.teamMetrics.engineerAttacksSuspectedBomb,
      engineerAttacksSuspectedBombWrong: series.teamMetrics.engineerAttacksSuspectedBombWrong,
      engineerEmptyMoves: series.teamMetrics.engineerEmptyMoves,
      engineerGoalMoves: series.teamMetrics.engineerGoalMoves,
      engineerIdleMoves: series.teamMetrics.engineerIdleMoves,
      engineerIdleRate:
        series.teamMetrics.engineerMoves > 0
          ? series.teamMetrics.engineerIdleMoves / series.teamMetrics.engineerMoves
          : 0,
      engineerGoalRate:
        series.teamMetrics.engineerMoves > 0
          ? series.teamMetrics.engineerGoalMoves / series.teamMetrics.engineerMoves
          : 0,
      engineerMineRate:
        series.teamMetrics.engineerAttacks > 0
          ? series.teamMetrics.engineerAttacksOnMine / series.teamMetrics.engineerAttacks
          : 0,
      engineerSuspectedMineHitRate:
        series.teamMetrics.engineerAttacksSuspectedMine > 0
          ? series.teamMetrics.engineerAttacksSuspectedMineHits /
            series.teamMetrics.engineerAttacksSuspectedMine
          : 0,
    },
    avgMoves: games > 0 ? series.totalMoves / games : 0,
    avgDurationMs: games > 0 ? series.totalDurationMs / games : 0,
  }
}

/**
 * 预先计算 baseline 在同组种子 / 阵营下的逐局结果，
 * 供所有候选做配对差值比较，同时避免重复跑 baseline。
 */
export const prepareBaselineEvaluation = (
  candidate: OfflineTuningCandidate = { id: 'baseline', tuning: {} },
  options: OfflineTuningOptions = {},
): { result: OfflineCandidateResult; outcomes: number[] } => {
  const baselineCandidate: OfflineTuningCandidate = { ...candidate, id: 'baseline' }
  const series = simulateSeries(baselineCandidate, options)
  const result = buildCandidateResult(
    baselineCandidate,
    series,
    series.outcomes,
    options,
  )
  return { result, outcomes: series.outcomes }
}

/**
 * 评估单个候选权重：候选方与默认权重方对抗，奇偶局交换阵营，
 * 并与 baseline 在同种子、同阵营下的结果做配对差值比较。
 */
export const evaluateTuningCandidate = (
  candidate: OfflineTuningCandidate,
  options: OfflineTuningOptions = {},
  context: CandidateEvaluationContext = {},
): OfflineCandidateResult => {
  const series = simulateSeries(candidate, options)
  let baselineOutcomes = context.baselineOutcomes
  if (!baselineOutcomes) {
    baselineOutcomes =
      candidate.id === 'baseline'
        ? series.outcomes
        : prepareBaselineEvaluation({ id: 'baseline', tuning: {} }, options).outcomes
  }
  return buildCandidateResult(candidate, series, baselineOutcomes, options)
}

export const finalizeOfflineTuning = (
  rawResults: OfflineCandidateResult[],
  options: OfflineTuningOptions = {},
): OfflineTuningResult => {
  const gamesPerCandidate = resolvePositiveGames(options.gamesPerCandidate)
  const minDelta = options.minDelta ?? 0
  const sorted = [...rawResults].sort((a, b) => {
    const aDelta = a.scoreDelta ?? a.score
    const bDelta = b.scoreDelta ?? b.score
    return bDelta - aDelta || b.score - a.score || a.id.localeCompare(b.id)
  })
  const baseline = sorted.find((item) => item.id === 'baseline')
  const baselineScore = baseline?.score ?? 0.5
  const results = sorted.map((item) => {
    let beatsBaseline = item.beatsBaseline ?? false
    if (typeof item.deltaLower === 'number') {
      beatsBaseline =
        item.id !== 'baseline' &&
        item.effectObserved !== false &&
        item.deltaLower > minDelta
    } else {
      beatsBaseline =
        item.id !== 'baseline' &&
        item.effectObserved !== false &&
        item.score > baselineScore &&
        (item.scoreLower ?? item.score) > baselineScore
    }
    return { ...item, beatsBaseline }
  })
  const best = results[0]
  const recommended =
    results.find((item) => item.beatsBaseline) ?? baseline ?? best
  return {
    seed: options.seed ?? 1,
    gamesPerCandidate,
    difficulty: options.difficulty ?? 'heuristic',
    visibility: options.visibility ?? 'dark',
    truncationScoring: options.truncationScoring ?? 'draw',
    results,
    best,
    recommended,
  }
}

export const runOfflineTuning = (
  options: OfflineTuningOptions = {},
): OfflineTuningResult => {
  const candidates = options.candidates ?? DEFAULT_TUNING_CANDIDATES
  const baselineCandidate =
    candidates.find((candidate) => candidate.id === 'baseline') ?? {
      id: 'baseline',
      tuning: {},
    }
  const prepared = prepareBaselineEvaluation(baselineCandidate, options)
  const rawResults = candidates.map((candidate) =>
    candidate.id === 'baseline'
      ? prepared.result
      : evaluateTuningCandidate(candidate, options, {
          baselineOutcomes: prepared.outcomes,
        }),
  )
  return finalizeOfflineTuning(rawResults, options)
}
