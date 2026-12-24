import { getAllLegalMoves, getLegalMoves } from './moves.ts'
import { eliminateSeat, resolveCombat, teamOfSeat } from './engine.ts'
import { materialEval, quickMoveScore } from './aiEval.ts'
import { openingBonus } from './aiBook.ts'
import { offenseObjectiveBonus, tacticalBonus } from './aiTactics.ts'
import { analyzeThreats } from './aiThreats.ts'
import { styleAdjustment, type StyleModel } from './aiStyle.ts'
import { ENDGAME, endgameEval, isEndgame } from './aiEndgame.ts'
import { endgameKnowledgeBonus } from './aiEndgameBook.ts'
import { DEFAULT_AI_TUNING, resolveTuning, type AiTuning } from './aiTuning.ts'
import { TranspositionTable, hashGameState } from './aiTransposition.ts'
import type { Board, GameState, Move, Seat, Team } from './types.ts'
import type { BeliefModel } from './aiBelief.ts'
import { sampleBoardFromBelief } from './aiBelief.ts'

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

  if (next.winner === null && next.noCaptureMoves >= 70) next.winner = 'draw'
  if (next.winner === null) settleFastTurn(next)
  return next
}

const terminalScore = (state: GameState, seat: Seat): number | null => {
  if (state.winner === null) return null
  if (state.winner === 'draw') return 0
  return state.winner === teamOfSeat(state, seat) ? 100_000 : -100_000
}

const evaluateForSeat = (state: GameState, seat: Seat): number =>
  isEndgame(state)
    ? endgameEval(state.board, seat, state.teams)
    : materialEval(state.board, seat, state.teams)

const FLAG_CAPTURE_BONUS = 5_000
const QUIESCENCE_DEPTH = 4
const QUIESCENCE_ENDGAME_DEPTH = 6

export interface QuiescenceOptions {
  depth?: number
  deadline?: number
  table?: TranspositionTable
  context?: { timedOut: boolean }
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

  const endgame = isEndgame(state)
  const remaining = options.depth ?? (endgame ? QUIESCENCE_ENDGAME_DEPTH : QUIESCENCE_DEPTH)
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY
  const table = options.table
  const context = options.context
  const stand = evaluateForSeat(state, seat)
  if (remaining <= 0) return stand
  if (now() >= deadline) {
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
    if (now() >= deadline) {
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

interface PuctNode {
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

const createPuctNode = (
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

const expandPuctNode = (node: PuctNode, state: GameState, branch: number): boolean => {
  if (node.expanded) return (node.children?.length ?? 0) > 0
  node.expanded = true
  const legal = getAllLegalMoves(state, state.turn)
  if (legal.length === 0) {
    node.children = []
    node.pending = []
    return false
  }
  const scored = legal
    .map((move) => ({
      move,
      prior: quickMoveScore(state.board, move, () => 0),
    }))
    .sort((a, b) => b.prior - a.prior)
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
): PuctNode => {
  const children = node.children as PuctNode[]
  const sqrtVisits = Math.sqrt(node.visits + 1)
  let best = children[0]
  let bestScore = -Infinity
  for (const child of children) {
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

const isMoveLegalInState = (state: GameState, move: Move): boolean =>
  getLegalMoves(state, move.from).some((candidate) => candidate.to === move.to)

interface PuctSimulationOptions {
  seat: Seat
  rootTeam: Team
  maxDepth: number
  deadline: number
  table: TranspositionTable
  rng: Rng
  puctC: number
  quiescenceDepth: number
  quiescenceEndgameDepth: number
}

// 单次公共信息集 PUCT 模拟：在共享树中选择着法，并沿当前抽样世界推进状态
const runPuctSimulation = (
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
  let node = root
  let state = worldState
  const path: PuctNode[] = [node]

  while (state.winner === null && node.depth < maxDepth) {
    if (!node.children || node.children.length === 0) {
      if (node.depth === 0) break
      if (!expandPuctNode(node, state, PUCT_BRANCH)) break
    } else if (node.depth > 0) {
      growPuctNode(node)
    }
    const maximizing = teamOfSeat(state, state.turn) === rootTeam
    const child = selectPuctChild(node, rng, puctC, maximizing)
    if (!child.move) break
    // 对手回合的共享子节点可能来自其他暗子世界，需要按当前世界校验走法合法性
    if (node.depth > 0 && !maximizing && !isMoveLegalInState(state, child.move)) break
    state = applyFast(state, child.move)
    node = child
    path.push(node)
  }

  const terminal = terminalScore(state, seat)
  const value =
    terminal !== null
      ? terminal
      : quiescence(state, seat, -Infinity, Infinity, {
          depth: isEndgame(state) ? quiescenceEndgameDepth : quiescenceDepth,
          deadline,
          table,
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
 * - 内部节点采用渐进展开，对手回合的共享着法需在当前抽样世界校验合法性；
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
): Move | null => {
  const moves = getAllLegalMoves(game, seat)
  if (moves.length === 0) return null

  const endgame = isEndgame(game)
  const tuning = resolveTuning(tuningOverrides)
  const drawBoard = sampleBoard ?? (() => sampleBoardFromBelief(game, belief, rng))
  // 启发式先验：在信念抽样局面上用快速评估预排候选，并叠加开局 / 残局知识库、战术与风格偏好
  const priorBoards = Array.from({ length: endgame ? 10 : 6 }, () => drawBoard())
  const priors = moves.map((move) => {
    let total = 0
    for (const board of priorBoards) total += quickMoveScore(board, move, () => 0)
    let prior =
      total / priorBoards.length +
      openingBonus(game, seat, move, tuning) +
      (endgame ? endgameKnowledgeBonus(game, seat, move, belief, tuning) : 0) +
      tacticalBonus(game, seat, move, belief) * tuning.tacticalWeight +
      offenseObjectiveBonus(game, seat, move, belief) +
      styleAdjustment(game, seat, move, style?.team) * tuning.styleWeight
    // 避免同一枚棋子在原地反复折返，工兵无目的绕行惩罚更重
    if (
      game.record?.seat === seat &&
      game.lastMove &&
      move.from === game.lastMove.to &&
      move.to === game.lastMove.from
    ) {
      prior -= game.board[move.from]?.type === 'engineer' ? 20 : 8
    }
    return prior
  })
  // 完整威胁图修正根节点先验：只检查先验靠前的候选，控制成本
  const threatBoard = priorBoards[0]
  if (threatBoard) {
    const threatIndices = priors
      .map((_, index) => index)
      .sort((a, b) => priors[b] - priors[a])
      .slice(0, 8)
    for (const index of threatIndices) {
      const after = applyFast({ ...game, board: threatBoard }, moves[index])
      priors[index] -= analyzeThreats(game, seat, after.board).loss
    }
  }
  const minPrior = Math.min(...priors)
  const offset = minPrior < 0 ? -minPrior + 1 : 1
  const sum = priors.reduce((acc, value) => acc + value + offset, 0) || 1
  const priorNorm = priors.map((value) => ((value + offset) / sum) * moves.length)

  // 根节点只保留先验靠前的固定候选，所有粒子世界共享同一组根着法与统计
  const rankedRoot = moves
    .map((move, index) => ({ move, prior: priorNorm[index] ?? 0 }))
    .sort((a, b) => b.prior - a.prior || moveKey(a.move).localeCompare(moveKey(b.move)))
    .slice(0, Math.min(PUCT_ROOT_BRANCH, moves.length))
  const rootPriorsNormalized = normalizePriors(rankedRoot.map((item) => item.prior))
  const rootTeam = teamOfSeat(game, seat)
  const root = createPuctNode(0, null, 1)
  root.expanded = true
  root.children = rankedRoot.map((item, index) =>
    createPuctNode(1, item.move, rootPriorsNormalized[index]),
  )

  const worldCount = endgame ? tuning.mctsEndgameWorlds : tuning.mctsWorlds
  const maxDepth = endgame ? tuning.mctsEndgameDepth : tuning.mctsDepth
  const worlds = Array.from({ length: worldCount }, () => drawBoard())
  // 置换表哈希包含完整抽样棋盘，多个粒子世界可以安全共用同一张表
  const table = new TranspositionTable(48_000)

  // 固定迭代预算模式传入 Infinity 时不做时间截止，由迭代上限决定搜索量
  const budget = Number.isFinite(timeBudgetMs)
    ? Math.max(20, Math.min(timeBudgetMs, 3000))
    : Number.POSITIVE_INFINITY
  const deadline = Number.isFinite(budget) ? now() + budget : Number.POSITIVE_INFINITY
  // 默认预算时残局提高迭代上限；显式传入更小的固定迭代预算时严格按上限执行
  const iterationCap =
    endgame && maxIterations >= DEFAULT_AI_TUNING.mctsMaxIterations
      ? Math.max(maxIterations, ENDGAME.mctsMaxIterations)
      : maxIterations
  let iterations = 0

  while (iterations < iterationCap && now() < deadline) {
    const worldState: GameState = {
      ...game,
      board: worlds[iterations % worlds.length],
    }
    runPuctSimulation(root, worldState, {
      seat,
      rootTeam,
      maxDepth,
      deadline,
      table,
      rng,
      puctC: tuning.mctsC,
      quiescenceDepth: tuning.quiescenceDepth,
      quiescenceEndgameDepth: tuning.quiescenceEndgameDepth,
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
