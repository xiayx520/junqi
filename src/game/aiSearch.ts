import { getAllLegalMoves, getLegalMoves } from './moves.ts'
import { eliminateSeat, resolveCombat, teamOfSeat } from './engine.ts'
import { materialEval, quickMoveScore } from './aiEval.ts'
import { openingBonus } from './aiBook.ts'
import {
  enemyFlagTargets,
  flagConversionBonus,
  offenseObjectiveBonus,
  repetitionPenalty,
  tacticalBonus,
} from './aiTactics.ts'
import { analyzeThreats } from './aiThreats.ts'
import { styleAdjustment, type StyleModel } from './aiStyle.ts'
import { ENDGAME, endgameEval, isEndgame } from './aiEndgame.ts'
import { endgameKnowledgeBonus } from './aiEndgameBook.ts'
import { DEFAULT_AI_TUNING, resolveTuning, type AiTuning } from './aiTuning.ts'
import { TranspositionTable, hashGameState } from './aiTransposition.ts'
import type { Board, GameState, Move, MoveRecord, Seat, Team } from './types.ts'
import type { BeliefModel } from './aiBelief.ts'
import { sampleBoardFromBelief, sampleDistinctBoards } from './aiBelief.ts'

type Rng = () => number

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const nextAliveTurn = (turn: Seat, eliminated: Record<Seat, boolean>): Seat => {
  for (let step = 1; step <= 4; step += 1) {
    const candidate = ((turn + step) % 4) as Seat
    if (!eliminated[candidate]) return candidate
  }
  return turn
}

const teamEliminated = (state: GameState, team: Team): boolean => {
  for (const seat of [0, 1, 2, 3] as const) {
    if (teamOfSeat(state, seat) === team && !state.eliminated[seat]) return false
  }
  return true
}

const removeOwnerPieces = (state: GameState, owner: Seat) => {
  for (const [nodeId, piece] of Object.entries(state.board)) {
    if (piece?.owner === owner) state.board[nodeId] = null
  }
}

const eliminateFastPlayer = (state: GameState, seat: Seat) => {
  if (state.eliminated[seat]) return
  state.eliminated = { ...state.eliminated, [seat]: true }
  removeOwnerPieces(state, seat)
  const team = teamOfSeat(state, seat)
  if (teamEliminated(state, team)) state.winner = team === 0 ? 1 : 0
}

// 与正式引擎 settleTurn 保持一致：跳过出局者，并连续处理无棋可走的玩家。
const settleFastTurn = (state: GameState) => {
  if (state.winner !== null) return
  let guard = 0
  while (guard < 8) {
    guard += 1
    state.turn = nextAliveTurn(state.turn, state.eliminated)
    if (getAllLegalMoves(state, state.turn).length > 0) return
    eliminateFastPlayer(state, state.turn)
    if (state.winner !== null) return
  }
}

// 轻量推演的状态浅拷贝：供无棋可走出局等快速状态推进使用，避免修改共享的抽样世界
const cloneFastState = (state: GameState): GameState => ({
  ...state,
  board: { ...state.board },
  eliminated: { ...state.eliminated },
  revealedFlags: { ...state.revealedFlags },
})

// 与正式引擎 eliminateSeat 保持一致：移除该座位棋子、判负/判胜并继续结算回合
export const eliminateSeatFast = (state: GameState, seat: Seat): GameState => {
  const next = cloneFastState(state)
  if (next.eliminated[seat]) return next
  eliminateFastPlayer(next, seat)
  if (next.winner === null) {
    next.turn = seat
    settleFastTurn(next)
  }
  return next
}

// 当前回合座位已在其他世界出局时，按引擎 advanceTurnFrom 语义跳过并结算
const advanceTurnFast = (state: GameState, seat: Seat): GameState => {
  const next = cloneFastState(state)
  next.turn = seat
  settleFastTurn(next)
  return next
}

// 轻量走子：不生成战报与完整时间线，供 MCTS / 残局搜索快速推演
export const applyFast = (state: GameState, move: Move): GameState => {
  const board = { ...state.board }
  const attacker = board[move.from]
  if (!attacker) return state
  const defender = board[move.to]
  const result = resolveCombat(attacker, defender)
  const next: GameState = {
    ...state,
    board,
    eliminated: state.eliminated,
    revealedFlags: state.revealedFlags,
    winner: state.winner,
    moveCount: state.moveCount + 1,
    noCaptureMoves: result.outcome === 'move' ? state.noCaptureMoves + 1 : 0,
    lastMove: move,
    record: null,
  }

  if (result.outcome === 'move') {
    board[move.to] = attacker
    board[move.from] = null
  } else if (result.outcome === 'flagCaptured' && defender) {
    board[move.to] = attacker
    board[move.from] = null
    next.eliminated = { ...state.eliminated, [defender.owner]: true }
    next.revealedFlags = { ...state.revealedFlags }
    removeOwnerPieces(next, defender.owner)
    if (teamEliminated(next, teamOfSeat(next, defender.owner))) {
      next.winner = teamOfSeat(next, defender.owner) === 0 ? 1 : 0
    }
  } else if (result.outcome === 'attackerWins' && defender) {
    board[move.to] = attacker
    board[move.from] = null
    if (defender.type === 'commander') {
      next.revealedFlags = { ...state.revealedFlags, [defender.owner]: true }
    }
  } else if (result.outcome === 'defenderWins') {
    board[move.from] = null
    if (attacker.type === 'commander') {
      next.revealedFlags = { ...state.revealedFlags, [attacker.owner]: true }
    }
  } else if (result.outcome === 'bothDie') {
    board[move.from] = null
    board[move.to] = null
    const flags = { ...state.revealedFlags }
    if (attacker.type === 'commander') flags[attacker.owner] = true
    if (defender?.type === 'commander') flags[defender.owner] = true
    next.revealedFlags = flags
    // 炸弹炸毁军旗：军旗方全军覆没
    if (defender?.type === 'flag') {
      next.eliminated = { ...state.eliminated, [defender.owner]: true }
      removeOwnerPieces(next, defender.owner)
      if (teamEliminated(next, teamOfSeat(next, defender.owner))) {
        next.winner = teamOfSeat(next, defender.owner) === 0 ? 1 : 0
      }
    }
  }

  if (next.winner === null && next.noCaptureMoves >= 70) {
    // 与正式引擎一致：下一家无棋可走时先结算淘汰 / 胜负，未分胜负再判和；
    // 否则保持原回合座位直接判和。
    const nextAlive = nextAliveTurn(next.turn, next.eliminated)
    if (getAllLegalMoves(next, nextAlive).length === 0) {
      settleFastTurn(next)
      if (next.winner === null) next.winner = 'draw'
    } else {
      next.winner = 'draw'
    }
  } else if (next.winner === null) {
    settleFastTurn(next)
  }
  return next
}

// 与正式引擎一致：淘汰指定座位并移除其全部棋子，再从给定回合起结算无棋可走座位与胜负
export const settleAfterElimination = (
  state: GameState,
  seat: Seat,
  turn: Seat = state.turn,
): GameState => {
  const next = cloneFastState(state)
  next.turn = turn
  if (!next.eliminated[seat]) eliminateFastPlayer(next, seat)
  if (next.winner === null) settleFastTurn(next)
  return next
}

export interface SimulatedMove {
  state: GameState
  flagCaptured: boolean
  capturedFlagOwner: Seat | null
  changed: boolean
}

// AI 轻量推演走子：与 applyFast / 正式引擎一致地处理夺旗淘汰、无棋可走淘汰与终局判定
export const simulateMoveForEval = (
  game: GameState,
  board: Board,
  move: Move,
): SimulatedMove => {
  const attacker = board[move.from]
  if (!attacker) {
    return {
      state: { ...game, board },
      flagCaptured: false,
      capturedFlagOwner: null,
      changed: false,
    }
  }
  const defender = board[move.to] ?? null
  const result = resolveCombat(attacker, defender)
  const flagCaptured =
    result.outcome === 'flagCaptured' ||
    (result.outcome === 'bothDie' && defender?.type === 'flag')
  const capturedFlagOwner = flagCaptured ? (defender?.owner ?? null) : null
  // 按走子方回合推进，保证后续 settleTurn 与真实引擎从同一座位开始轮转
  const state = applyFast({ ...game, board, turn: attacker.owner }, move)
  return { state, flagCaptured, capturedFlagOwner, changed: true }
}

const terminalScore = (state: GameState, seat: Seat): number | null => {
  if (state.winner === null) return null
  if (state.winner === 'draw') return 0
  return state.winner === teamOfSeat(state, seat) ? 100_000 : -100_000
}

const evaluateForSeat = (
  state: GameState,
  seat: Seat,
  tuning?: Partial<AiTuning>,
): number =>
  isEndgame(state, tuning)
    ? endgameEval(state.board, seat, state.teams, tuning)
    : materialEval(state.board, seat, state.teams, tuning)

const FLAG_CAPTURE_BONUS = 5_000
const QUIESCENCE_DEPTH = 4
const QUIESCENCE_ENDGAME_DEPTH = 6

export interface QuiescenceOptions {
  depth?: number
  deadline?: number
  table?: TranspositionTable
  context?: { timedOut: boolean }
  tuning?: Partial<AiTuning>
  clock?: () => number
}

/**
 * 吃子静态搜索（quiescence）：
 * - 叶节点先取静态评估作为 stand-pat，再只继续推演吃子着法；
 * - 使用 alpha-beta 与置换表，避免在叶节点把“下一步就被吃回”的局面误判为好棋；
 * - 只用于搜索评估，不改变最终返回的根着法集合。
 */
export const quiescence = (
  state: GameState,
  seat: Seat,
  alpha: number,
  beta: number,
  options: QuiescenceOptions = {},
): number => {
  const terminal = terminalScore(state, seat)
  if (terminal !== null) return terminal

  const endgame = isEndgame(state, options.tuning)
  const remaining = options.depth ?? (endgame ? QUIESCENCE_ENDGAME_DEPTH : QUIESCENCE_DEPTH)
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY
  const clock = options.clock ?? now
  const table = options.table
  const context = options.context
  const stand = evaluateForSeat(state, seat, options.tuning)
  if (remaining <= 0) return stand
  if (clock() >= deadline) {
    if (context) context.timedOut = true
    return stand
  }

  const useTable = table !== undefined && state.noCaptureMoves < 60
  const key = useTable ? hashGameState(state) : 0
  const alpha0 = alpha
  const beta0 = beta
  if (useTable) {
    const hit = table.probe(key)
    if (hit && hit.depth >= remaining) {
      if (hit.bound === 'exact') return hit.score
      if (hit.bound === 'lower') alpha = Math.max(alpha, hit.score)
      else beta = Math.min(beta, hit.score)
      if (alpha >= beta) return hit.score
    }
  }

  const maximizing = teamOfSeat(state, state.turn) === teamOfSeat(state, seat)
  let best = stand
  if (maximizing) alpha = Math.max(alpha, stand)
  else beta = Math.min(beta, stand)

  if (alpha >= beta) {
    if (useTable) {
      const bound = best <= alpha0 ? 'upper' : best >= beta0 ? 'lower' : 'exact'
      table.store(key, remaining, best, bound)
    }
    return best
  }

  // 无棋可走的玩家会出局；静态搜索同样要处理这种情况，否则会漏掉“吃掉最后一子”的胜势
  const legalMoves = getAllLegalMoves(state, state.turn)
  if (legalMoves.length === 0) {
    // 当前玩家无子可走直接出局；不能调用 advanceTurnFrom，否则会跳过本人
    const advanced = eliminateSeat(state, state.turn)
    const terminalAfterPass = terminalScore(advanced, seat)
    if (terminalAfterPass !== null) return terminalAfterPass
    return quiescence(advanced, seat, alpha, beta, {
      depth: remaining - 1,
      deadline,
      table,
      context,
      tuning: options.tuning,
      clock,
    })
  }

  // 只保留吃子着法；快速评分用于优先搜索收益最大的交换
  const moves = legalMoves
    .filter((move) => state.board[move.to] !== null)
    .map((move) => ({ move, score: quickMoveScore(state.board, move, () => 0) }))
    .sort((a, b) => b.score - a.score)
    .map((item) => item.move)

  if (moves.length === 0) {
    if (useTable) table.store(key, remaining, best, 'exact')
    return best
  }

  const moverIsRootTeam = maximizing
  for (const move of moves) {
    if (clock() >= deadline) {
      if (context) context.timedOut = true
      return best
    }
    const defender = state.board[move.to]
    const child = applyFast(state, move)
    let bonus = 0
    if (defender?.type === 'flag' && child.winner === null) {
      bonus = moverIsRootTeam ? FLAG_CAPTURE_BONUS : -FLAG_CAPTURE_BONUS
    }
    const score =
      quiescence(child, seat, alpha, beta, {
        depth: remaining - 1,
        deadline,
        table,
        context,
        tuning: options.tuning,
        clock,
      }) + bonus
    if (maximizing) {
      if (score > best) best = score
      if (best > alpha) alpha = best
    } else {
      if (score < best) best = score
      if (best < beta) beta = best
    }
    if (alpha >= beta) break
  }

  if (useTable && !context?.timedOut) {
    const bound = best <= alpha0 ? 'upper' : best >= beta0 ? 'lower' : 'exact'
    table.store(key, remaining, best, bound)
  }
  return best
}

// 评估值以子力分为单位（几十到上百），默认探索常数见 aiTuning.ts
// 公共信息集 PUCT：整棵树共享访问统计，每次模拟抽样一个暗子世界推进状态
const PUCT_BRANCH = 8
const PUCT_INITIAL_BRANCH = 3
const PUCT_ROOT_BRANCH = 16

export interface PuctNode {
  depth: number
  visits: number
  // 所有节点统一保存根阵营视角的平均价值，简化跨世界共享与备份
  value: number
  move: Move | null
  prior: number
  children: PuctNode[] | null
  // 渐进展开尚未打开的候选着法与归一化先验
  pending: Array<{ move: Move; prior: number }> | null
  expanded: boolean
}

const moveKey = (move: Move): string => `${move.from}|${move.to}`

export const createPuctNode = (
  depth: number,
  move: Move | null,
  prior = 0,
): PuctNode => ({
  depth,
  visits: 0,
  value: 0,
  move,
  prior,
  children: null,
  pending: null,
  expanded: false,
})

const normalizePriors = (values: number[]): number[] => {
  if (values.length === 0) return []
  const min = Math.min(...values)
  const offset = min <= 0 ? -min + 0.5 : 0.5
  const sum = values.reduce((total, value) => total + value + offset, 0) || 1
  return values.map((value) => (value + offset) / sum)
}

const PUCT_INTERNAL_EVAL_LIMIT = 3
const PUCT_INTERNAL_EVAL_SCALE = 0.4
const ROOT_THREAT_TOP_MOVES = 12
const PRIOR_FLAG_CAPTURE_BONUS = 5000

const scorePuctMoveCandidates = (
  state: GameState,
  legalMoves: Move[],
  tuning: AiTuning,
): Array<{ move: Move; prior: number }> => {
  const scored = legalMoves
    .map((move) => ({
      move,
      prior: quickMoveScore(state.board, move, () => 0),
    }))
    .sort((a, b) => b.prior - a.prior)
  // 内部节点只给快速评分最高的少量候选补轻量评估增量，控制评估调用次数
  const evalLimit = Math.min(PUCT_INTERNAL_EVAL_LIMIT, scored.length)
  if (evalLimit > 0 && tuning.rootEvalPriorWeight !== 0) {
    const mover = state.turn
    const baseEval = evaluateForSeat(state, mover, tuning)
    for (let index = 0; index < evalLimit; index += 1) {
      const simulation = simulateMoveForEval(state, state.board, scored[index].move)
      let delta = 0
      if (simulation.state.winner !== null) {
        delta = (terminalScore(simulation.state, mover) ?? 0) - baseEval
      } else if (simulation.flagCaptured) {
        delta = 500
      } else if (simulation.changed) {
        delta = evaluateForSeat(simulation.state, mover, tuning) - baseEval
      }
      scored[index].prior += delta * tuning.rootEvalPriorWeight * PUCT_INTERNAL_EVAL_SCALE
    }
  }
  return scored
}

/**
 * 根节点先验：快速评分均值 + 2～3 个抽样局面的静态评估增量 + 开局/残局知识库、战术、进攻目标与风格偏好。
 */
export const rootPriorScores = (
  game: GameState,
  seat: Seat,
  moves: Move[],
  belief: BeliefModel,
  boards: Board[],
  tuning: AiTuning,
  style?: StyleModel,
  records?: readonly MoveRecord[],
): number[] => {
  const endgame = isEndgame(game, tuning)
  const evalBoards = boards.slice(0, endgame ? 3 : 2)
  const evalStates: GameState[] = evalBoards.map((board) => ({ ...game, board }))
  const baseEvals = evalStates.map((state) => evaluateForSeat(state, seat, tuning))
  // 评估增量使用根座位视角
  return moves.map((move) => {
    let quickTotal = 0
    for (const board of boards) quickTotal += quickMoveScore(board, move, () => 0)
    let prior = boards.length > 0 ? quickTotal / boards.length : 0
    if (evalStates.length > 0 && tuning.rootEvalPriorWeight !== 0) {
      let deltaTotal = 0
      for (let index = 0; index < evalStates.length; index += 1) {
        const state = evalStates[index]
        const simulation = simulateMoveForEval(state, state.board, move)
        if (simulation.state.winner !== null) {
          deltaTotal += (terminalScore(simulation.state, seat) ?? 0) - baseEvals[index]
        } else if (simulation.flagCaptured) {
          deltaTotal += PRIOR_FLAG_CAPTURE_BONUS
        } else if (simulation.changed) {
          deltaTotal += evaluateForSeat(simulation.state, seat, tuning) - baseEvals[index]
        }
      }
      prior += (deltaTotal / evalStates.length) * tuning.rootEvalPriorWeight
    }
    prior +=
      openingBonus(game, seat, move, tuning, records) +
      (endgame ? endgameKnowledgeBonus(game, seat, move, belief, tuning) : 0) +
      tacticalBonus(game, seat, move, belief, records) * tuning.tacticalWeight +
      offenseObjectiveBonus(game, seat, move, belief, records) * tuning.attackObjectiveWeight +
      flagConversionBonus(game, seat, move, belief, tuning) +
      styleAdjustment(game, seat, move, style?.team) * tuning.styleWeight +
      repetitionPenalty(game, seat, move, belief, records)
    return prior
  })
}

// 完整威胁图修正根节点先验：只检查先验靠前的候选，跨 2～3 个抽样局面平均
export const refineRootThreats = (
  game: GameState,
  seat: Seat,
  moves: Move[],
  priors: number[],
  boards: Board[],
  tuning: AiTuning,
  topLimit = ROOT_THREAT_TOP_MOVES,
): void => {
  const endgame = isEndgame(game, tuning)
  const threatBoards = boards.slice(0, endgame ? 3 : 2)
  if (threatBoards.length === 0 || tuning.rootThreatWeight === 0) return
  const indices = moves
    .map((_, index) => index)
    .sort((a, b) => priors[b] - priors[a])
    .slice(0, Math.min(topLimit, moves.length))
  for (const index of indices) {
    let loss = 0
    let valid = 0
    for (const board of threatBoards) {
      const simulation = simulateMoveForEval(game, board, moves[index])
      // 走子后已终局（夺旗或结算无棋可走淘汰）不再需要防守修正；单旗被夺仍继续评估威胁
      if (simulation.state.winner !== null) continue
      loss += analyzeThreats(simulation.state, seat, simulation.state.board).loss
      valid += 1
    }
    if (valid > 0) priors[index] -= (loss / valid) * tuning.rootThreatWeight
  }
}

const expandPuctNode = (
  node: PuctNode,
  state: GameState,
  branch: number,
  tuning: AiTuning,
  legalOverride?: Move[],
): boolean => {
  if (node.expanded) return (node.children?.length ?? 0) > 0
  node.expanded = true
  const legal = legalOverride ?? getAllLegalMoves(state, state.turn)
  if (legal.length === 0) {
    node.children = []
    node.pending = []
    return false
  }
  const scored = scorePuctMoveCandidates(state, legal, tuning)
  const picked = scored.slice(0, Math.min(branch, scored.length))
  const priors = normalizePriors(picked.map((item) => item.prior))
  const initial = Math.min(PUCT_INITIAL_BRANCH, picked.length)
  node.children = picked
    .slice(0, initial)
    .map((item, index) => createPuctNode(node.depth + 1, item.move, priors[index]))
  node.pending = picked
    .slice(initial)
    .map((item, index) => ({ move: item.move, prior: priors[initial + index] }))
  return node.children.length > 0
}

// 渐进展开：节点访问越多再开放更多候选，避免低预算下把访问摊薄到过多分支
const growPuctNode = (node: PuctNode): void => {
  if (!node.pending || node.pending.length === 0 || !node.children) return
  const allowed = Math.min(
    PUCT_BRANCH,
    2 + Math.floor(Math.sqrt(Math.max(1, node.visits))),
  )
  while (node.children.length < allowed && node.pending.length > 0) {
    const next = node.pending.shift() as { move: Move; prior: number }
    node.children.push(createPuctNode(node.depth + 1, next.move, next.prior))
  }
}

const selectPuctChild = (
  node: PuctNode,
  rng: Rng,
  puctC: number,
  maximizing: boolean,
  isLegal?: (move: Move) => boolean,
): PuctNode | null => {
  const children = node.children
  if (!children || children.length === 0) return null
  const sqrtVisits = Math.sqrt(node.visits + 1)
  let best: PuctNode | null = null
  let bestScore = -Infinity
  for (const child of children) {
    if (!child.move) continue
    if (isLegal && !isLegal(child.move)) continue
    const q = child.visits > 0 ? child.value / child.visits : 0
    const u = (puctC * child.prior * sqrtVisits) / (1 + child.visits)
    const score = (maximizing ? q : -q) + u + rng() * 1e-6
    if (score > bestScore) {
      bestScore = score
      best = child
    }
  }
  return best
}

// 抽样世界的合法着法集合：必须同时校验指定座位、座位出局状态与真实走子规则
const isMoveLegalForSeat = (
  state: GameState,
  move: Move,
  targetsCache: Map<string, Set<string>>,
  mover: Seat,
): boolean => {
  const piece = state.board[move.from]
  if (!piece || piece.owner !== mover || state.eliminated[piece.owner]) return false
  let targets = targetsCache.get(move.from)
  if (!targets) {
    targets = new Set(getLegalMoves(state, move.from).map((candidate) => candidate.to))
    targetsCache.set(move.from, targets)
  }
  return targets.has(move.to)
}

const isMoveLegalForTurn = (
  state: GameState,
  move: Move,
  targetsCache: Map<string, Set<string>>,
): boolean => isMoveLegalForSeat(state, move, targetsCache, state.turn)

// 共享树子节点在当前世界全部非法时，从当前世界合法着法动态补齐候选：
// 先提升 pending 中合法的候选，再从合法着法里按快速评分取前几个建立新子节点。
const addDynamicLegalChildren = (
  node: PuctNode,
  state: GameState,
  legalMoves: Move[],
  tuning: AiTuning,
): void => {
  if (!node.children) node.children = []
  const legalKeys = new Set(legalMoves.map(moveKey))
  const existingKeys = new Set<string>()
  for (const child of node.children) {
    if (child.move) existingKeys.add(moveKey(child.move))
  }
  if (node.pending && node.pending.length > 0) {
    for (let index = node.pending.length - 1; index >= 0; index -= 1) {
      const item = node.pending[index]
      const key = moveKey(item.move)
      if (!legalKeys.has(key)) continue
      if (!existingKeys.has(key)) {
        node.children.push(createPuctNode(node.depth + 1, item.move, item.prior))
        existingKeys.add(key)
      }
      node.pending.splice(index, 1)
    }
  }
  const hasLegalChild = node.children.some(
    (child) => child.move !== null && legalKeys.has(moveKey(child.move)),
  )
  if (hasLegalChild) return
  const missing = legalMoves.filter((move) => !existingKeys.has(moveKey(move)))
  if (missing.length === 0) return
  const scored = scorePuctMoveCandidates(state, missing, tuning)
  const picked = scored.slice(0, Math.min(PUCT_INITIAL_BRANCH, scored.length))
  const priors = normalizePriors(picked.map((item) => item.prior))
  picked.forEach((item, index) => {
    node.children?.push(createPuctNode(node.depth + 1, item.move, priors[index]))
  })
}

export interface PuctSimulationOptions {
  seat: Seat
  rootTeam: Team
  maxDepth: number
  deadline: number
  table: TranspositionTable
  rng: Rng
  puctC: number
  quiescenceDepth: number
  quiescenceEndgameDepth: number
  tuning?: Partial<AiTuning>
  clock?: () => number
}

// 单次公共信息集 PUCT 模拟：在共享树中选择着法，并沿当前抽样世界推进状态。
// 共享子节点可能在另一个暗子世界展开，因此每一步都按当前世界的真实合法着法过滤；
// 当前世界没有合法共享子节点时动态补齐；无棋可走的座位按正式引擎语义出局跳过。
export const runPuctSimulation = (
  root: PuctNode,
  worldState: GameState,
  options: PuctSimulationOptions,
): void => {
  const {
    seat,
    rootTeam,
    maxDepth,
    deadline,
    table,
    rng,
    puctC,
    quiescenceDepth,
    quiescenceEndgameDepth,
  } = options
  const clock = options.clock ?? now
  const tuning = resolveTuning(options.tuning)
  let node = root
  let state = worldState
  const path: PuctNode[] = [node]
  let noMoveGuard = 0

  while (state.winner === null && node.depth < maxDepth) {
    // 单次模拟内部也按 deadline 及时停下，避免长路径模拟大幅超出预算
    if (clock() >= deadline) break
    const isRoot = node.depth === 0
    if (!isRoot && node.children && node.children.length > 0) {
      growPuctNode(node)
    }
    // 根层轮到根座位本方（rootTeam），不依赖模拟世界里的 state.turn；内部节点按当前回合方阵营判定
    const maximizing = isRoot
      ? teamOfSeat(state, seat) === rootTeam
      : teamOfSeat(state, state.turn) === rootTeam
    const legalTargets = new Map<string, Set<string>>()
    const legalCheck = isRoot
      ? (move: Move) => isMoveLegalForSeat(state, move, legalTargets, seat)
      : (move: Move) => isMoveLegalForTurn(state, move, legalTargets)
    let child = node.children?.length
      ? selectPuctChild(node, rng, puctC, maximizing, legalCheck)
      : null
    if (!child) {
      // 根节点子节点只来自根座位的合法着法：根层不动态补入当前回合方着法；
      // 抽样世界中根子着法全部失效时直接结束本次模拟，沿用静态估值。
      if (isRoot) break
      const legalMoves = getAllLegalMoves(state, state.turn)
      if (legalMoves.length === 0) {
        if (noMoveGuard >= 8) break
        noMoveGuard += 1
        if (state.eliminated[state.turn]) {
          const previousTurn = state.turn
          state = advanceTurnFast(state, state.turn)
          if (state.winner === null && state.turn === previousTurn) break
        } else {
          state = eliminateSeatFast(state, state.turn)
        }
        continue
      }
      if (!node.expanded) {
        expandPuctNode(node, state, PUCT_BRANCH, tuning, legalMoves)
      } else {
        addDynamicLegalChildren(node, state, legalMoves, tuning)
      }
      legalTargets.clear()
      child = selectPuctChild(node, rng, puctC, maximizing, legalCheck)
      if (!child) break
    }
    if (!child.move) break
    if (isRoot) {
      // 根着法属于 seat：先把模拟世界回合对齐到 seat，走子后再按正式轮转结算
      state = applyFast({ ...state, turn: seat }, child.move)
    } else {
      state = applyFast(state, child.move)
    }
    node = child
    path.push(node)
  }

  const terminal = terminalScore(state, seat)
  const value =
    terminal !== null
      ? terminal
      : quiescence(state, seat, -Infinity, Infinity, {
          depth: isEndgame(state, tuning) ? quiescenceEndgameDepth : quiescenceDepth,
          deadline,
          table,
          tuning,
          clock,
        })
  // 所有节点统一累计根阵营视角的价值
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const item = path[index]
    item.visits += 1
    item.value += value
  }
}

/**
 * 公共信息集 PUCT / MCTS：
 * - 整棵树共享访问统计与先验，每次模拟抽样一个暗子世界推进状态；
 * - 内部节点采用渐进展开，共享着法在所有回合都需按当前抽样世界的合法着法集合校验，
 *   没有合法共享子节点时动态补选；无棋可走的座位按正式引擎出局语义推进；
 * - 先验来自快速评估、开局库、战术偏好、对手风格与根节点威胁图；
 * - 叶节点用吃子静态搜索（置换表加速），减少“下一步被反吃”的误判；
 * - 所有节点统一累计根阵营视角价值，预算耗尽后选择访问次数最多的根着法。
 */
export const chooseMcts = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
  rng: Rng,
  timeBudgetMs: number,
  maxIterations = 4000,
  sampleBoard?: () => Board,
  style?: StyleModel,
  tuningOverrides?: Partial<AiTuning>,
  records?: readonly MoveRecord[],
  deadline?: number,
  clock: () => number = now,
): Move | null => {
  const moves = getAllLegalMoves(game, seat)
  if (moves.length === 0) return null

  // 固定迭代预算模式传入 Infinity 时不做时间截止，由迭代上限决定搜索量
  const budget = Number.isFinite(timeBudgetMs)
    ? Math.max(20, Math.min(timeBudgetMs, 3000))
    : Number.POSITIVE_INFINITY
  const effectiveDeadline =
    deadline ?? (Number.isFinite(budget) ? clock() + budget : Number.POSITIVE_INFINITY)
  const expired = () => clock() >= effectiveDeadline

  const tuning = resolveTuning(tuningOverrides)
  const endgame = isEndgame(game, tuning)
  const drawBoard = sampleBoard ?? (() => sampleBoardFromBelief(game, belief, rng))
  // 启发式先验：快速评估 + 抽样局面评估增量 + 开局 / 残局知识库、战术、进攻目标与风格偏好
  const priorBoards = sampleDistinctBoards(drawBoard, endgame ? 10 : 6, belief)
  const priors = rootPriorScores(game, seat, moves, belief, priorBoards, tuning, style, records)
  // 完整威胁图修正根节点先验：前 12 候选跨 2～3 个抽样局面平均，控制成本
  // 预算已耗尽时跳过该精修，直接用基础先验兜底，避免前置开销拉长决策耗时
  if (!expired()) refineRootThreats(game, seat, moves, priors, priorBoards, tuning)
  const minPrior = Math.min(...priors)
  const offset = minPrior < 0 ? -minPrior + 1 : 1
  const sum = priors.reduce((acc, value) => acc + value + offset, 0) || 1
  const priorNorm = priors.map((value) => ((value + offset) / sum) * moves.length)

  // 根节点只保留先验靠前的固定候选，所有粒子世界共享同一组根着法与统计。
  // 夺旗收束单独兜底：任何抽样世界中可立即夺旗的着法、以及最接近军旗候选的若干收束着法，
  // 不能被普通先验截断在根候选之外。
  const conversionBonuses = expired()
    ? moves.map(() => 0)
    : moves.map((move) => flagConversionBonus(game, seat, move, belief, tuning))
  const flagNodeSet = expired() ? new Set<string>() : new Set(enemyFlagTargets(game, seat, belief).flagNodes)
  const forcedCapture = expired()
    ? moves.map(() => false)
    : moves.map(
        (move) =>
          flagNodeSet.has(move.to) &&
          priorBoards.some((board) => simulateMoveForEval(game, board, move).flagCaptured),
      )
  const conversionKeys = new Set(
    moves
      .map((move, index) => ({ key: moveKey(move), bonus: conversionBonuses[index] ?? 0 }))
      .filter((item) => item.bonus > 0)
      .sort((a, b) => b.bonus - a.bonus || a.key.localeCompare(b.key))
      .slice(0, 4)
      .map((item) => item.key),
  )
  // MCTS 根节点对工兵着法做职责收敛：每个工兵只保留当前根先验最高的一手
  // （排雷 / 高疑似炸弹目标推进 / 已可夺旗，且已包含战术、防折返与威胁修正），
  // 避免搜索树让工兵脱离职责四处试探，或把刚出营又折返的着法误判为职责着法。
  const engineerMoveScores = moves.map((move, index) => {
    const attacker = game.board[move.from]
    if (!attacker || attacker.type !== 'engineer') return null
    return priors[index] ?? 0
  })
  const bestEngineerMove = new Map<string, { key: string; score: number }>()
  moves.forEach((move, index) => {
    const score = engineerMoveScores[index]
    if (score === null) return
    const attacker = game.board[move.from]
    if (!attacker) return
    const key = moveKey(move)
    const current = bestEngineerMove.get(attacker.id)
    if (!current || score > current.score || (score === current.score && key < current.key)) {
      bestEngineerMove.set(attacker.id, { key, score })
    }
  })
  const restrictedEngineers = new Set<string>()
  const engineerBestKeys = new Set<string>()
  bestEngineerMove.forEach((best, pieceId) => {
    if (best.score <= 0) return
    restrictedEngineers.add(pieceId)
    engineerBestKeys.add(best.key)
  })
  const engineerKeys = new Set(
    moves
      .map((move, index) => ({ key: moveKey(move), bonus: engineerMoveScores[index] ?? 0 }))
      .filter((item) => item.bonus > 0)
      .sort((a, b) => b.bonus - a.bonus || a.key.localeCompare(b.key))
      .slice(0, 3)
      .map((item) => item.key),
  )
  const allEntries = moves.map((move, index) => ({ move, index })).filter(({ move }) => {
    const attacker = game.board[move.from]
    if (!attacker || attacker.type !== 'engineer') return true
    if (!restrictedEngineers.has(attacker.id)) return true
    return engineerBestKeys.has(moveKey(move))
  })
  const candidateEntries = allEntries.length > 0 ? allEntries : moves.map((move, index) => ({ move, index }))
  const rankedRoot = candidateEntries
    .map(({ move, index }) => {
      const key = moveKey(move)
      const forced = forcedCapture[index] ?? false
      const conversion = conversionKeys.has(key)
      const engineerObjective = engineerKeys.has(key)
      const basePrior = priorNorm[index] ?? 0
      return {
        move,
        forced,
        conversion,
        engineerObjective,
        prior: forced ? 5000 + basePrior : conversion || engineerObjective ? basePrior + 1.5 : basePrior,
      }
    })
    .sort(
      (a, b) =>
        Number(b.forced) - Number(a.forced) ||
        Number(b.conversion) - Number(a.conversion) ||
        b.prior - a.prior ||
        moveKey(a.move).localeCompare(moveKey(b.move)),
    )
    .slice(0, Math.min(PUCT_ROOT_BRANCH, candidateEntries.length))
  const rootPriorsNormalized = normalizePriors(rankedRoot.map((item) => item.prior))
  const rootTeam = teamOfSeat(game, seat)
  const root = createPuctNode(0, null, 1)
  root.expanded = true
  root.children = rankedRoot.map((item, index) =>
    createPuctNode(1, item.move, rootPriorsNormalized[index]),
  )

  const worldCount = endgame ? tuning.mctsEndgameWorlds : tuning.mctsWorlds
  const maxDepth = endgame ? tuning.mctsEndgameDepth : tuning.mctsDepth
  const sampledWorlds = expired() ? [] : sampleDistinctBoards(drawBoard, worldCount, belief)
  // 兜底：即使调用方传入异常世界数导致抽样为空，也保证至少有一个可推演世界
  const worlds =
    sampledWorlds.length > 0
      ? sampledWorlds
      : [priorBoards[0] ?? sampleBoardFromBelief(game, belief, rng)]
  // 置换表哈希包含完整抽样棋盘，多个粒子世界可以安全共用同一张表
  const table = new TranspositionTable(48_000)

  // 默认预算时残局提高迭代上限；显式传入更小的固定迭代预算时严格按上限执行
  const iterationCap =
    endgame && maxIterations >= DEFAULT_AI_TUNING.mctsMaxIterations
      ? Math.max(maxIterations, ENDGAME.mctsMaxIterations)
      : maxIterations
  let iterations = 0

  while (iterations < iterationCap && !expired()) {
    const worldState: GameState = {
      ...game,
      board: worlds[iterations % worlds.length],
    }
    runPuctSimulation(root, worldState, {
      seat,
      rootTeam,
      maxDepth,
      deadline: effectiveDeadline,
      table,
      rng,
      puctC: tuning.mctsC,
      quiescenceDepth: tuning.quiescenceDepth,
      quiescenceEndgameDepth: tuning.quiescenceEndgameDepth,
      tuning,
      clock,
    })
    iterations += 1
  }

  let bestChild: PuctNode | null = null
  for (const child of root.children ?? []) {
    if (
      !bestChild ||
      child.visits > bestChild.visits ||
      (child.visits === bestChild.visits && child.value > bestChild.value)
    ) {
      bestChild = child
    }
  }
  if (bestChild?.move) return bestChild.move

  // 极短预算下可能还没有完成任何访问，退回先验最高的根着法
  return rankedRoot[0]?.move ?? moves[0]
}
