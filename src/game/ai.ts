import { nodesById, railNodeIds } from './board.ts'
import { findMovePath, getAllLegalMoves } from './moves.ts'
import { teamOf } from './pieces.ts'
import { buildBelief, collectHistoryRecords, createBeliefSampler, type BeliefModel, type LayoutPriorMode } from './aiBelief.ts'
import {
  chooseMcts,
  settleAfterElimination,
  simulateMoveForEval,
  type SimulatedMove,
} from './aiSearch.ts'
import {
  chooseFlagConversionSearch,
  chooseEndgameSearch,
  shouldUseEndgameSearch,
  shouldUseFlagConversionSearch,
} from './aiEndgameSearch.ts'
import { materialEval, PIECE_VALUE, quickMoveScore } from './aiEval.ts'
import { openingBonus } from './aiBook.ts'
import {
  flagConversionBonus,
  offenseObjectiveBonus,
  repetitionPenalty,
  tacticalBonus,
} from './aiTactics.ts'
import { analyzeThreats } from './aiThreats.ts'
import { analyzeOpponentStyles, styleAdjustment, type StyleModel } from './aiStyle.ts'
import { endgameEval, isEndgame } from './aiEndgame.ts'
import { endgameKnowledgeBonus } from './aiEndgameBook.ts'
import { resolveTuning, type AiTuning } from './aiTuning.ts'
import type {
  AiDifficulty,
  Board,
  GameState,
  Move,
  MoveRecord,
  Piece,
  Seat,
  VisibilityMode,
} from './types.ts'

// 单机模式：玩家固定执下方，其余三方由电脑控制
export const HUMAN_SEAT: Seat = 0
export const AI_MOVE_DELAY_MS = 1500

const SAMPLE_COUNT = 8
const SHALLOW_SAMPLE_COUNT = 5
const SHALLOW_TOP_MOVES = 8
const SHALLOW_REPLIES = 4
// 接近 70 步无吃子和棋时，根据领先/落后调整吃子倾向
const DRAW_WARNING_MOVES = 55

export interface AiMoveTrace {
  flagConversionMoves: number
}

export interface AiMoveOptions {
  difficulty?: AiDifficulty
  rng?: () => number
  // 历史局面用于战报推断；默认只使用当前局面
  history?: GameState[]
  // 压缩后的战报记录，优先于 history；Web Worker 走这条路径
  records?: MoveRecord[]
  timeBudgetMs?: number
  // 单机电脑使用规则化 AI 阵型先验；联机代管默认使用温和通用先验
  layoutPrior?: LayoutPriorMode
  layoutPriorSeats?: readonly Seat[]
  // 离线自对弈调参时覆盖知识库 / 战术权重；默认使用标准权重
  tuning?: Partial<AiTuning>
  // 调用方传入可变对象时记录结构化搜索是否接管过当前着法
  trace?: AiMoveTrace
  // 可选时钟注入（供预算测试使用），默认使用单调时钟
  clock?: () => number
}

type Rng = () => number

const teamOfSeat = (game: GameState, seat: Seat) => game.teams?.[seat] ?? teamOf(seat)
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const opponentsOf = (game: GameState, seat: Seat): Seat[] =>
  ([0, 1, 2, 3] as Seat[]).filter(
    (item) => !game.eliminated[item] && teamOfSeat(game, item) !== teamOfSeat(game, seat),
  )

const teammatesOf = (game: GameState, seat: Seat): Seat[] =>
  ([0, 1, 2, 3] as Seat[]).filter(
    (item) => item !== seat && !game.eliminated[item] && teamOfSeat(game, item) === teamOfSeat(game, seat),
  )

const FLAG_CAPTURE_BONUS = 5_000
const TERMINAL_WIN_SCORE = 1_000_000

// 只有被夺旗方所在整队出局（含同回合无棋可走淘汰）才算终局夺旗；单旗被夺在 2v2 中仍继续对局
export const isTerminalFlagCapture = (
  game: GameState,
  capturedFlagOwner: Seat | null,
): boolean => {
  if (capturedFlagOwner === null) return false
  if (game.winner !== null) return game.winner !== 'draw'
  const settled = settleAfterElimination(game, capturedFlagOwner, game.turn)
  return settled.winner !== null && settled.winner !== 'draw'
}

// 静态局面评估升级：子力 + 行营 + 司令存活 + 军旗守卫，残局使用专用评估；结算后终局给终局分
const evaluateBoard = (
  simulation: SimulatedMove,
  seat: Seat,
  endgame: boolean,
  tuning?: Partial<AiTuning>,
): number => {
  const { state, capturedFlagOwner } = simulation
  const ownTeam = teamOfSeat(state, seat)
  if (state.winner !== null) {
    if (state.winner === 'draw') return 0
    return state.winner === ownTeam ? TERMINAL_WIN_SCORE : -TERMINAL_WIN_SCORE
  }
  const base = endgame
    ? endgameEval(state.board, seat, state.teams, tuning)
    : materialEval(state.board, seat, state.teams, tuning)
  if (capturedFlagOwner === null) return base
  const capturedTeam = teamOfSeat(state, capturedFlagOwner)
  return base + (capturedTeam === ownTeam ? -FLAG_CAPTURE_BONUS : FLAG_CAPTURE_BONUS)
}

interface TeammateIntent {
  target: string
  attackerValue: number
  path: string[]
}

interface CoordinationInfo {
  intents: TeammateIntent[]
  // 正在威胁队友的敌子位置，按抽样局面累计出现次数
  threats: Map<string, number>
  samples: number
}

// 队友意图共享：在多个信念抽样局面上推断队友目标、路线和威胁，按出现频率加权
const buildCoordination = (
  game: GameState,
  seat: Seat,
  samples: Board[],
): CoordinationInfo => {
  const boards = samples.slice(0, 3)
  const intents: TeammateIntent[] = []
  const threats = new Map<string, number>()
  const team = teamOfSeat(game, seat)

  for (const board of boards) {
    const state: GameState = { ...game, board }
    for (const teammate of teammatesOf(game, seat)) {
      const moves = getAllLegalMoves(state, teammate)
      let best: { move: Move; value: number } | null = null
      for (const move of moves) {
        const defender = board[move.to]
        if (!defender || teamOfSeat(game, defender.owner) === team) continue
        const value = PIECE_VALUE[defender.type]
        if (!best || value > best.value) best = { move, value }
      }
      if (!best) continue
      const attacker = board[best.move.from] as Piece
      intents.push({
        target: best.move.to,
        attackerValue: PIECE_VALUE[attacker.type],
        path: findMovePath(state, best.move.from, best.move.to) ?? [],
      })
    }

    for (const enemy of opponentsOf(game, seat)) {
      for (const move of getAllLegalMoves(state, enemy)) {
        const defender = board[move.to]
        if (!defender || teamOfSeat(game, defender.owner) !== team) continue
        // 自己受到的威胁交给常规评估，这里只关心队友和队友军旗
        if (defender.owner === seat) continue
        if (defender.type === 'flag' || PIECE_VALUE[defender.type] >= 9) {
          threats.set(move.from, (threats.get(move.from) ?? 0) + 1)
        }
      }
    }
  }

  return { intents, threats, samples: Math.max(1, boards.length) }
}

// 队友协同评分：抢队友目标、挡住队友路线扣分；吃掉威胁队友的敌子加分
const coordinationAdjust = (
  move: Move,
  board: Board,
  info: CoordinationInfo,
): number => {
  const attacker = board[move.from]
  if (!attacker) return 0
  const attackerValue = PIECE_VALUE[attacker.type]
  const confidence = 1 / info.samples
  let score = 0
  for (const intent of info.intents) {
    if (move.to === intent.target) {
      // 队友也能吃掉同一目标时，用更便宜的棋子抢攻更划算
      const benefit = attackerValue < intent.attackerValue ? 2 : -6
      score += benefit * confidence
    } else if (intent.path.includes(move.to)) {
      score -= 8 * confidence
    }
  }
  const threatCount = info.threats.get(move.to) ?? 0
  if (threatCount > 0) score += 5 * (threatCount / info.samples)
  return score
}

const heuristicScores = (
  game: GameState,
  seat: Seat,
  moves: Move[],
  samples: Board[],
  rng: Rng,
  coordination: CoordinationInfo,
  belief: BeliefModel,
  style: StyleModel | undefined,
  tuning: AiTuning,
  records?: readonly MoveRecord[],
): number[] => {
  const endgame = isEndgame(game, tuning)
  return moves.map((move) => {
    let total = 0
    for (const sample of samples) {
      const simulation = simulateMoveForEval(game, sample, move)
      total += evaluateBoard(simulation, seat, endgame, tuning)
    }
    let score = total / samples.length

    // 接近 70 步无吃子和棋：领先时主动寻找吃子避免被拖和，落后时保留和棋机会
    if (game.noCaptureMoves >= DRAW_WARNING_MOVES) {
      const edge = materialEval(samples[0] ?? game.board, seat, game.teams)
      const capture = Boolean(game.board[move.to])
      const urgency = game.noCaptureMoves >= 67 ? 2 : 1
      if (edge > 20) {
        score += (capture ? 25 : -3) * urgency
      } else if (edge < -20) {
        score += (capture ? -15 : 3) * urgency
      }
    }

    // 使用本座位完整走子历史避免同子来回折返与无进展绕圈
    const movingPiece = (samples[0] ?? game.board)[move.from]
    score += repetitionPenalty(game, seat, move, belief, records)
    if (nodesById[move.to]?.kind === 'center') score += 0.6
    if (railNodeIds.has(move.to)) {
      // 工兵上铁路不再无条件加分：只在朝分配的排雷 / 高疑似炸弹目标推进时
      // 由 engineerTargetApproachBonus 给分，避免无目的铁路空走。
      if (movingPiece?.type === 'commander') score += 0.8
      else if (movingPiece?.type !== 'engineer') score += 0.4
    }
    score += coordinationAdjust(move, samples[0] ?? game.board, coordination)
    // 规则型开局库只对非吃子着法提供小幅偏好，不覆盖战术评估
    score += openingBonus(game, seat, move, tuning, records)
    // 残局知识库：拆雷、抢旗、护旗与机动偏好
    if (endgame) {
      score += endgameKnowledgeBonus(game, seat, move, belief, tuning)
    }
    // 工兵排雷、炸弹换大棋的战术偏好
    score += tacticalBonus(game, seat, move, belief, records) * tuning.tacticalWeight
    // 全程进攻目标：向敌方军旗候选 / 已亮军旗推进，避免中盘只在家调动
    score += offenseObjectiveBonus(game, seat, move, belief, records) * tuning.attackObjectiveWeight
    // 夺旗收束：直接夺旗、占军旗邻位、清理守旗子与压缩候选位的独立目标
    score += flagConversionBonus(game, seat, move, belief, tuning)
    // 对手风格倾向：爱进攻则回防，偏稳则前出探路
    score += styleAdjustment(game, seat, move, style?.team) * tuning.styleWeight
    // 近似着法之间保留少量随机性，避免每局完全相同的走法
    score += rng() * 0.8
    return score
  })
}

const THREAT_TOP_MOVES = 8
const THREAT_ENDGAME_TOP_MOVES = 10

// 完整威胁图修正：只对基础评分靠前的着法推演走完后的全盘即时威胁，
// 覆盖军旗、司令、队友棋子、反吃交换与多路分兵威胁。
const refineThreatScores = (
  game: GameState,
  seat: Seat,
  moves: Move[],
  scores: number[],
  samples: Board[],
  tuning: AiTuning,
): void => {
  if (samples.length === 0) return
  const endgame = isEndgame(game, tuning)
  const topLimit = Math.min(
    endgame ? THREAT_ENDGAME_TOP_MOVES : THREAT_TOP_MOVES,
    moves.length,
  )
  const indices = moves
    .map((_, index) => index)
    .sort((a, b) => scores[b] - scores[a])
    .slice(0, topLimit)
  // 普通局面用 2 个抽样局面，残局用 3 个，降低单粒子类型噪声
  const boards = samples.slice(0, endgame ? 3 : 2)
  for (const index of indices) {
    let loss = 0
    for (const board of boards) {
      const simulation = simulateMoveForEval(game, board, moves[index])
      // 走子后已终局（夺旗或结算无棋可走淘汰）不再需要防守修正；单旗被夺仍继续评估威胁
      if (simulation.state.winner !== null) continue
      loss += analyzeThreats(simulation.state, seat, simulation.state.board).loss
    }
    scores[index] -= (loss / boards.length) * tuning.rootThreatWeight
  }
}

const chooseBest = (moves: Move[], scores: number[], rng: Rng): Move => {
  let best = -Infinity
  let bestMoves: Move[] = []
  moves.forEach((move, index) => {
    const score = scores[index]
    if (score > best) {
      best = score
      bestMoves = [move]
    } else if (Math.abs(score - best) < 1e-9) {
      bestMoves.push(move)
    }
  })
  return bestMoves[Math.floor(rng() * bestMoves.length)] ?? moves[0]
}

// 浅层搜索：对启发式排名靠前的着法，推演对手最有威胁的几步应手
const chooseShallow = (
  game: GameState,
  seat: Seat,
  moves: Move[],
  samples: Board[],
  rng: Rng,
  coordination: CoordinationInfo,
  belief: BeliefModel,
  style: StyleModel | undefined,
  tuning: AiTuning,
  records?: readonly MoveRecord[],
  deadline = Number.POSITIVE_INFINITY,
  clock: () => number = now,
): Move => {
  const endgame = isEndgame(game, tuning)
  const base = heuristicScores(
    game,
    seat,
    moves,
    samples,
    rng,
    coordination,
    belief,
    style,
    tuning,
    records,
  )
  refineThreatScores(game, seat, moves, base, samples, tuning)
  const topLimit = endgame ? tuning.endgameShallowTopMoves : SHALLOW_TOP_MOVES
  const ranked = moves
    .map((move, index) => ({ move, index, score: base[index] }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topLimit)
  const enemies = opponentsOf(game, seat)
  const searchSamples = samples.slice(0, endgame ? 3 : 2)

  let bestMove = ranked[0]?.move ?? moves[0]
  let bestScore = -Infinity
  for (const candidate of ranked) {
    // 低预算档下按统一 deadline 提前结束浅层推演，保留当前最优着法
    if (clock() >= deadline) break
    const { move } = candidate
    let worst = Infinity
    let flagWin = false
    for (const sample of searchSamples) {
      const after = simulateMoveForEval(game, sample, move)
      if (after.state.winner === teamOfSeat(game, seat)) {
        flagWin = true
        break
      }
      let value = evaluateBoard(after, seat, endgame, tuning)
      if (after.state.winner === null) {
        const replyState = after.state
        for (const enemy of enemies) {
          // 按快速评估挑出对手威胁最大的应手，再逐一计算最坏局面
          const replies = getAllLegalMoves(replyState, enemy)
            .map((reply) => ({ reply, threat: quickMoveScore(after.state.board, reply, rng) }))
            .sort((a, b) => b.threat - a.threat)
            .slice(0, endgame ? tuning.endgameShallowReplies : SHALLOW_REPLIES)
          for (const { reply } of replies) {
            const simulation = simulateMoveForEval(after.state, after.state.board, reply)
            // 单旗被夺不是终局，继续按普通评估计分；只有结算后终局才返回 ±终局分
            value = Math.min(value, evaluateBoard(simulation, seat, endgame, tuning))
          }
        }
      }
      worst = Math.min(worst, value)
    }
    const score = flagWin
      ? 1_000_000
      : candidate.score * 0.3 + (worst === Infinity ? 0 : worst) * 0.7
    if (score > bestScore) {
      bestScore = score
      bestMove = move
    }
  }
  return bestMove
}

/**
 * 为指定座位选择一步棋。
 *
 * 暗棋不会被直接读取：先根据可见局面与历史战报构建信念（记牌、军旗 / 地雷 / 炸弹约束），
 * 再从信念中抽样多个可能局面，按难度分别使用随机、启发式、浅层搜索或 MCTS 决策。
 */
export const chooseAiMove = (
  game: GameState,
  seat: Seat,
  visibility: VisibilityMode,
  rngOrOptions: Rng | AiMoveOptions = Math.random,
): Move | null => {
  if (game.winner !== null) return null
  const options: AiMoveOptions =
    typeof rngOrOptions === 'function' ? { rng: rngOrOptions } : rngOrOptions
  const clock = options.clock ?? now
  // 决策调用的统一截止时间：信念构建、采样器初始化、根先验与各搜索阶段共用同一预算
  const totalBudget = options.timeBudgetMs ?? 800
  const deadline = Number.isFinite(totalBudget)
    ? clock() + Math.min(Math.max(0, totalBudget), 3000)
    : Number.POSITIVE_INFINITY
  const remainingMs = () =>
    Number.isFinite(deadline) ? Math.max(0, deadline - clock()) : Number.POSITIVE_INFINITY
  const moves = getAllLegalMoves(game, seat)
  if (moves.length === 0) return null

  const rng = options.rng ?? Math.random
  const difficulty: AiDifficulty = options.difficulty ?? 'heuristic'
  const tuning = resolveTuning(options.tuning)

  if (difficulty === 'random') {
    return moves[Math.floor(rng() * moves.length)] ?? moves[0]
  }

  // 合并完整战报与本座位走子历史：信念、防折返与推进判断共用同一份按步数去重的记录
  const records = collectHistoryRecords(game, options.history ?? [], options.records ?? [])
  const belief: BeliefModel = buildBelief(
    game,
    seat,
    visibility,
    [],
    records,
    { layoutPrior: options.layoutPrior, layoutPriorSeats: options.layoutPriorSeats },
  )
  const endgame = isEndgame(game, tuning)
  // 粒子滤波采样器：本回合只生成一次粒子池，后续残局搜索 / MCTS / 启发式共用
  const sampler = createBeliefSampler(game, belief, rng, {
    poolSize: endgame ? 96 : 64,
  })
  const style = analyzeOpponentStyles(game, seat, belief.evidence)
  // 极小残局使用确定化 alpha-beta 精确搜索；启发式难度也启用，但限制预算保持响应
  if (remainingMs() > 0 && shouldUseEndgameSearch(game, tuning.endgameSearchMaxPieces)) {
    const budget =
      difficulty === 'heuristic'
        ? Math.min(remainingMs(), 400)
        : remainingMs()
    const endgameMove = chooseEndgameSearch(game, seat, belief, rng, budget, sampler, tuning, records)
    if (endgameMove) return endgameMove
  }
  // 残局夺旗验证：只接管明确的立即/两步强制夺旗，未验证成功仍交回原难度搜索
  if (remainingMs() > 0 && shouldUseFlagConversionSearch(game, seat, belief, tuning)) {
    const budgetBase = Math.min(remainingMs(), 1600)
    const conversionBudget = Math.min(120, Math.max(40, Math.floor(budgetBase * 0.08)))
    const flagMove = chooseFlagConversionSearch(
      game,
      seat,
      belief,
      rng,
      conversionBudget,
      sampler,
      tuning,
    )
    if (flagMove) {
      if (options.trace) options.trace.flagConversionMoves += 1
      return flagMove
    }
  }
  if (difficulty === 'mcts') {
    return chooseMcts(
      game,
      seat,
      belief,
      rng,
      remainingMs(),
      tuning.mctsMaxIterations,
      sampler,
      style,
      tuning,
      records,
      deadline,
      clock,
    )
  }

  const sampleCount =
    difficulty === 'search'
      ? endgame
        ? tuning.endgameShallowSamples
        : SHALLOW_SAMPLE_COUNT
      : endgame
        ? tuning.endgameHeuristicSamples
        : SAMPLE_COUNT
  const samples: Board[] = []
  for (let i = 0; i < sampleCount; i += 1) {
    samples.push(sampler())
  }
  const coordination = buildCoordination(game, seat, samples)

  if (difficulty === 'search') {
    return chooseShallow(
      game,
      seat,
      moves,
      samples,
      rng,
      coordination,
      belief,
      style,
      tuning,
      records,
      deadline,
      clock,
    )
  }
  const scores = heuristicScores(
    game,
    seat,
    moves,
    samples,
    rng,
    coordination,
    belief,
    style,
    tuning,
    records,
  )
  refineThreatScores(game, seat, moves, scores, samples, tuning)
  return chooseBest(moves, scores, rng)
}
