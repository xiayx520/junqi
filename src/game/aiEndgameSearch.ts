import { sampleBoardFromBelief, type BeliefModel } from './aiBelief.ts'
import { countPieces, endgameEval } from './aiEndgame.ts'
import { applyFast } from './aiSearch.ts'
import { advanceTurnFrom, teamOfSeat } from './engine.ts'
import { getAllLegalMoves } from './moves.ts'
import { quickMoveScore } from './aiEval.ts'
import type { GameState, Move, Seat } from './types.ts'

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
const FLAG_CAPTURE_BONUS = 5000

// 只有非常小的残局才做精确搜索，避免分支爆炸
export const shouldUseEndgameSearch = (game: GameState): boolean =>
  game.winner === null && countPieces(game.board) <= 8

const enemyFlagCount = (state: GameState, rootSeat: Seat): number => {
  const team = teamOfSeat(state, rootSeat)
  let count = 0
  Object.values(state.board).forEach((piece) => {
    if (piece?.type === 'flag' && teamOfSeat(state, piece.owner) !== team) count += 1
  })
  return count
}

// 夺掉一面军旗即使没有立刻结束整队，也应按极高价值处理
const applyWithFlagBonus = (
  state: GameState,
  move: Move,
  rootSeat: Seat,
): { child: GameState; bonus: number } => {
  const before = enemyFlagCount(state, rootSeat)
  const child = applyFast(state, move)
  const after = enemyFlagCount(child, rootSeat)
  return { child, bonus: before > after ? FLAG_CAPTURE_BONUS : 0 }
}

const search = (
  state: GameState,
  rootSeat: Seat,
  depth: number,
  alpha: number,
  beta: number,
  deadline: number,
): number => {
  if (state.winner !== null) {
    if (state.winner === 'draw') return 0
    return state.winner === teamOfSeat(state, rootSeat) ? 100_000 : -100_000
  }
  if (depth <= 0 || now() >= deadline) {
    return endgameEval(state.board, rootSeat, state.teams)
  }

  const moves = getAllLegalMoves(state, state.turn)
  if (moves.length === 0) {
    return search(advanceTurnFrom(state, state.turn), rootSeat, depth - 1, alpha, beta, deadline)
  }

  const maximizing = teamOfSeat(state, state.turn) === teamOfSeat(state, rootSeat)
  // 用快速评分做走法排序，提高 alpha-beta 剪枝效率
  const ordered = moves
    .map((move) => ({ move, score: quickMoveScore(state.board, move, () => 0) }))
    .sort((a, b) => (maximizing ? b.score - a.score : a.score - b.score))
    .map((item) => item.move)

  if (maximizing) {
    let best = -Infinity
    for (const move of ordered) {
      const { child, bonus } = applyWithFlagBonus(state, move, rootSeat)
      best = Math.max(best, search(child, rootSeat, depth - 1, alpha, beta, deadline) + bonus)
      alpha = Math.max(alpha, best)
      if (alpha >= beta) break
    }
    return best
  }

  let best = Infinity
  for (const move of ordered) {
    const { child, bonus } = applyWithFlagBonus(state, move, rootSeat)
    best = Math.min(best, search(child, rootSeat, depth - 1, alpha, beta, deadline) + bonus)
    beta = Math.min(beta, best)
    if (alpha >= beta) break
  }
  return best
}

/**
 * 极小残局搜索：从暗子信念抽样多个完整局面，对根着法做 alpha-beta 推演，
 * 取所有抽样局面的平均分。只在剩余棋子很少时启用，避免拖慢中局 MCTS。
 */
export const chooseEndgameSearch = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
  rng: () => number,
  timeBudgetMs: number,
): Move | null => {
  const rootMoves = getAllLegalMoves(game, seat)
  if (rootMoves.length === 0) return null
  const total = countPieces(game.board)
  const sampleCount = total <= 6 ? 4 : 3
  const depth = total <= 6 ? 5 : 3
  const deadline = now() + Math.max(50, timeBudgetMs)
  const samples = Array.from({ length: sampleCount }, () =>
    sampleBoardFromBelief(game, belief, rng),
  )
  // 先按快速评估排序，保证夺旗等关键着法在时间耗尽前先被搜索
  const orderingBoard = samples[0] ?? game.board
  const orderedMoves = [...rootMoves].sort(
    (a, b) => quickMoveScore(orderingBoard, b, () => 0) - quickMoveScore(orderingBoard, a, () => 0),
  )

  let bestMove: Move | null = null
  let bestScore = -Infinity
  for (const move of orderedMoves) {
    let totalScore = 0
    const directFlag = samples.some((board) => board[move.to]?.type === 'flag')
    for (const board of samples) {
      const sampled: GameState = { ...game, board }
      const { child, bonus } = applyWithFlagBonus(sampled, move, seat)
      totalScore += search(child, seat, depth - 1, -Infinity, Infinity, deadline) + bonus
    }
    // 能立刻夺旗的着法优先于几步之后再夺旗
    if (directFlag) totalScore += FLAG_CAPTURE_BONUS
    const score = totalScore / samples.length
    if (score > bestScore) {
      bestScore = score
      bestMove = move
    } else if (Math.abs(score - bestScore) < 1e-9 && rng() < 0.5) {
      bestMove = move
    }
  }
  return bestMove
}
