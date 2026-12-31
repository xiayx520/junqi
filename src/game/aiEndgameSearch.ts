import { sampleBoardFromBelief, sampleDistinctBoards, type BeliefModel } from './aiBelief.ts'
import { countPieces, endgameEval, isEndgame } from './aiEndgame.ts'
import { applyFast, quiescence, refineRootThreats, rootPriorScores } from './aiSearch.ts'
import { enemyFlagTargets, flagConversionBonus } from './aiTactics.ts'
import { eliminateSeat, teamOfSeat } from './engine.ts'
import { getAllLegalMoves } from './moves.ts'
import { quickMoveScore } from './aiEval.ts'
import { TranspositionTable, hashGameState } from './aiTransposition.ts'
import { resolveTuning, type AiTuning } from './aiTuning.ts'
import type { Board, GameState, Move, MoveRecord, Seat } from './types.ts'

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
const FLAG_CAPTURE_BONUS = 5000

// 残局精确搜索的棋子上限；超过后分支过多，交给 MCTS
export const ENDGAME_SEARCH_MAX_PIECES = 14

export const shouldUseEndgameSearch = (
  game: GameState,
  maxPieces: number = ENDGAME_SEARCH_MAX_PIECES,
): boolean => game.winner === null && countPieces(game.board) <= maxPieces

// 夺掉一面军旗即使没有立刻结束整队，也应按极高价值处理；奖励按走子方是否属于根方阵营符号化
export const applyWithFlagBonus = (
  state: GameState,
  move: Move,
  rootSeat: Seat,
): { child: GameState; bonus: number } => {
  const capturingFlag = state.board[move.to]?.type === 'flag'
  const moverIsRootTeam = teamOfSeat(state, state.turn) === teamOfSeat(state, rootSeat)
  const bonus = capturingFlag
    ? moverIsRootTeam
      ? FLAG_CAPTURE_BONUS
      : -FLAG_CAPTURE_BONUS
    : 0
  return { child: applyFast(state, move), bonus }
}

const moveKey = (move: Move): string => `${move.from}|${move.to}`

interface SearchContext {
  timedOut: boolean
}

const search = (
  state: GameState,
  rootSeat: Seat,
  depth: number,
  alpha: number,
  beta: number,
  deadline: number,
  context: SearchContext,
  table: TranspositionTable,
  quiescenceTable: TranspositionTable,
  quiescenceDepth: number,
  tuning: AiTuning,
): number => {
  if (state.winner !== null) {
    if (state.winner === 'draw') return 0
    return state.winner === teamOfSeat(state, rootSeat) ? 100_000 : -100_000
  }
  if (now() >= deadline) {
    context.timedOut = true
    return endgameEval(state.board, rootSeat, state.teams, tuning)
  }

  const useTable = state.noCaptureMoves < 60
  const key = useTable ? hashGameState(state) : 0
  const alpha0 = alpha
  const beta0 = beta
  let ttMove: Move | undefined
  if (useTable) {
    const hit = table.probe(key)
    if (hit && hit.depth >= depth) {
      if (hit.bound === 'exact') return hit.score
      if (hit.bound === 'lower') alpha = Math.max(alpha, hit.score)
      else beta = Math.min(beta, hit.score)
      if (alpha >= beta) return hit.score
    }
    ttMove = hit?.bestMove
  }
  // 叶节点不再直接取静态评估，而是用吃子静态搜索清理“下一步被反吃”的战术
  if (depth <= 0) {
    return quiescence(state, rootSeat, alpha, beta, {
      depth: quiescenceDepth,
      deadline,
      table: quiescenceTable,
      context,
      tuning,
    })
  }

  const moves = getAllLegalMoves(state, state.turn)
  if (moves.length === 0) {
    // 当前玩家无子可走直接出局；advanceTurnFrom 会跳过本人，不能用于这里
    return search(
      eliminateSeat(state, state.turn),
      rootSeat,
      depth - 1,
      alpha,
      beta,
      deadline,
      context,
      table,
      quiescenceTable,
      quiescenceDepth,
      tuning,
    )
  }

  // 用快速评分做走法排序；该评分以走子方视角计算，因此极大 / 极小节点都按降序
  const ordered = moves
    .map((move) => ({ move, score: quickMoveScore(state.board, move, () => 0) }))
    .sort((a, b) => b.score - a.score)
    .map((item) => item.move)
  if (ttMove) {
    const index = ordered.findIndex(
      (move) => move.from === ttMove?.from && move.to === ttMove?.to,
    )
    if (index > 0) {
      const [best] = ordered.splice(index, 1)
      ordered.unshift(best)
    }
  }

  let bestMove = ordered[0]
  if (teamOfSeat(state, state.turn) === teamOfSeat(state, rootSeat)) {
    let best = -Infinity
    for (const move of ordered) {
      const { child, bonus } = applyWithFlagBonus(state, move, rootSeat)
      const score =
        search(
          child,
          rootSeat,
          depth - 1,
          alpha,
          beta,
          deadline,
          context,
          table,
          quiescenceTable,
          quiescenceDepth,
          tuning,
        ) + bonus
      if (score > best) {
        best = score
        bestMove = move
      }
      if (context.timedOut) return best
      alpha = Math.max(alpha, best)
      if (alpha >= beta) break
    }
    if (useTable && !context.timedOut) {
      const bound = best <= alpha0 ? 'upper' : best >= beta0 ? 'lower' : 'exact'
      table.store(key, depth, best, bound, bestMove)
    }
    return best
  }

  let best = Infinity
  for (const move of ordered) {
    const { child, bonus } = applyWithFlagBonus(state, move, rootSeat)
    const score =
      search(
        child,
        rootSeat,
        depth - 1,
        alpha,
        beta,
        deadline,
        context,
        table,
        quiescenceTable,
        quiescenceDepth,
        tuning,
      ) + bonus
    if (score < best) {
      best = score
      bestMove = move
    }
    if (context.timedOut) return best
    beta = Math.min(beta, best)
    if (alpha >= beta) break
  }
  if (useTable && !context.timedOut) {
    const bound = best <= alpha0 ? 'upper' : best >= beta0 ? 'lower' : 'exact'
    table.store(key, depth, best, bound, bestMove)
  }
  return best
}

/**
 * 极小残局搜索：从暗子信念抽样多个完整局面，对根着法做迭代加深的 alpha-beta 推演。
 * 时间预算内保留最后一个完整深度的最佳着法，避免半途超时的分数影响决策。
 */
export const chooseEndgameSearch = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
  rng: () => number,
  timeBudgetMs: number,
  sampleBoard?: () => Board,
  tuningOverrides?: Partial<AiTuning>,
  records?: readonly MoveRecord[],
): Move | null => {
  const rootMoves = getAllLegalMoves(game, seat)
  if (rootMoves.length === 0) return null
  const tuning = resolveTuning(tuningOverrides)
  const total = countPieces(game.board)
  const sampleCount = total <= 6 ? 4 : total <= 8 ? 3 : 2
  const maxDepth = total <= 6 ? 6 : total <= 8 ? 5 : 4
  const deadline = now() + Math.max(50, timeBudgetMs)
  const drawBoard = sampleBoard ?? (() => sampleBoardFromBelief(game, belief, rng))
  const samples = sampleDistinctBoards(drawBoard, sampleCount, belief)
  // 每个抽样局面各自使用独立的置换表，避免不同暗子类型的世界互相污染
  const tables = samples.map(() => new TranspositionTable(20_000))
  const quiescenceTables = samples.map(() => new TranspositionTable(20_000))
  // 根着法排序使用与 MCTS 一致的改进先验：快速评分 + 取样评估增量 + 知识/战术/进攻目标，并做威胁修正
  const rootPriors = rootPriorScores(game, seat, rootMoves, belief, samples, tuning, undefined, records)
  refineRootThreats(game, seat, rootMoves, rootPriors, samples, tuning)
  const priorByKey = new Map<string, number>()
  rootMoves.forEach((move, index) => {
    priorByKey.set(moveKey(move), rootPriors[index] ?? 0)
  })
  let orderedMoves = [...rootMoves].sort(
    (a, b) => (priorByKey.get(moveKey(b)) ?? -Infinity) - (priorByKey.get(moveKey(a)) ?? -Infinity),
  )
  let bestMove: Move | null = orderedMoves[0] ?? null
  const previousScores = new Map<string, number>()

  for (let depth = 1; depth <= maxDepth; depth += 1) {
    const context: SearchContext = { timedOut: false }
    let depthBestMove: Move | null = null
    let depthBestScore = -Infinity
    let depthBestTieBreak = -Infinity
    if (depth > 1) {
      // 上一轮深度的着法得分决定本轮排序，提高 alpha-beta 剪枝效率
      orderedMoves = [...orderedMoves].sort(
        (a, b) =>
          (previousScores.get(moveKey(b)) ?? -Infinity) -
          (previousScores.get(moveKey(a)) ?? -Infinity),
      )
    }

    for (const move of orderedMoves) {
      if (context.timedOut) break
      let totalScore = 0
      for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex += 1) {
        // 根着法属于 seat：抽样世界回合先对齐到 seat，走子后再按正式轮转结算
        const sampled: GameState = { ...game, board: samples[sampleIndex], turn: seat }
        const { child, bonus } = applyWithFlagBonus(sampled, move, seat)
        totalScore +=
          search(
            child,
            seat,
            depth - 1,
            -Infinity,
            Infinity,
            deadline,
            context,
            tables[sampleIndex],
            quiescenceTables[sampleIndex],
            tuning.quiescenceEndgameDepth,
            tuning,
          ) + bonus
        if (context.timedOut) break
      }
      if (context.timedOut) break
      // 各抽样局面的夺旗奖励已由 applyWithFlagBonus 逐局面计入，这里取真实结果平均，不再重复加分
      const score = totalScore / samples.length
      previousScores.set(moveKey(move), score)
      // 同分时优先保留根先验更高的着法，避免在“怎么走都赢”时随机选远路
      const tieBreak = priorByKey.get(moveKey(move)) ?? 0
      if (
        score > depthBestScore + 1e-9 ||
        (Math.abs(score - depthBestScore) <= 1e-9 &&
          (tieBreak > depthBestTieBreak + 1e-9 ||
            (Math.abs(tieBreak - depthBestTieBreak) <= 1e-9 && rng() < 0.5)))
      ) {
        depthBestScore = score
        depthBestTieBreak = tieBreak
        depthBestMove = move
      }
    }

    if (context.timedOut || !depthBestMove) break
    bestMove = depthBestMove
    // 下一轮优先搜索当前最佳着法，便于更早得到稳定结果
    orderedMoves = [depthBestMove, ...orderedMoves.filter((item) => item !== depthBestMove)]
    if (now() >= deadline) break
  }
  return bestMove
}

// 夺旗验证搜索：残局但总棋子仍多于全盘精确搜索阈值时，只对接近军旗候选的少量着法做两步验证
export const FLAG_CONVERSION_SEARCH_MAX_MOVES = 10
export const FLAG_CONVERSION_SCORE_THRESHOLD = 1000
const FLAG_CONVERSION_SEARCH_DEPTH = 2

export const shouldUseFlagConversionSearch = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
  tuningOverrides?: Partial<AiTuning>,
): boolean => {
  const tuning = resolveTuning(tuningOverrides)
  // 复用残局搜索关闭开关，避免测试或特殊模式下绕过显式关闭
  if (tuning.endgameSearchMaxPieces <= 0) return false
  if (game.winner !== null) return false
  if (shouldUseEndgameSearch(game, tuning.endgameSearchMaxPieces)) return false
  if (!isEndgame(game, tuning)) return false
  if (enemyFlagTargets(game, seat, belief).flagNodes.length === 0) return false
  const moves = getAllLegalMoves(game, seat)
  return moves.some((move) => flagConversionBonus(game, seat, move, belief, tuning) > 0)
}

/**
 * 在残局阶段寻找“立即夺旗或两步内强制夺旗”的着法。
 *
 * 全盘精确搜索仍然只在总棋子很少时触发；这里只检查与军旗候选、守旗子和夺旗邻位相关的
 * 少量根着法，并且只有验证结果达到夺旗量级时才接管决策，否则返回 null 交回 MCTS。
 */
export const chooseFlagConversionSearch = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
  rng: () => number,
  timeBudgetMs: number,
  sampleBoard?: () => Board,
  tuningOverrides?: Partial<AiTuning>,
): Move | null => {
  const tuning = resolveTuning(tuningOverrides)
  if (!shouldUseFlagConversionSearch(game, seat, belief, tuning)) return null
  const candidates = getAllLegalMoves(game, seat)
    .map((move) => ({
      move,
      bonus: flagConversionBonus(game, seat, move, belief, tuning),
      quick: quickMoveScore(game.board, move, () => 0),
    }))
    .filter((item) => item.bonus > 0)
    .sort(
      (a, b) =>
        b.bonus + Math.max(0, b.quick) * 0.05 - (a.bonus + Math.max(0, a.quick) * 0.05),
    )
    .slice(0, FLAG_CONVERSION_SEARCH_MAX_MOVES)
  if (candidates.length === 0) return null

  const deadline = now() + Math.max(30, timeBudgetMs)
  const drawBoard = sampleBoard ?? (() => sampleBoardFromBelief(game, belief, rng))
  const samples = sampleDistinctBoards(drawBoard, 2, belief)
  const tables = samples.map(() => new TranspositionTable(8_000))
  const quiescenceTables = samples.map(() => new TranspositionTable(8_000))
  const quiescenceDepth = Math.min(2, tuning.quiescenceEndgameDepth)
  let bestMove: Move | null = null
  let bestScore = -Infinity

  for (const { move } of candidates) {
    if (now() >= deadline) break
    const context: SearchContext = { timedOut: false }
    let totalScore = 0
    let completedSamples = 0
    for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex += 1) {
      // 根着法属于 seat：抽样世界回合先对齐到 seat，走子后再按正式轮转结算
      const sampled: GameState = { ...game, board: samples[sampleIndex], turn: seat }
      const { child, bonus } = applyWithFlagBonus(sampled, move, seat)
      totalScore +=
        search(
          child,
          seat,
          FLAG_CONVERSION_SEARCH_DEPTH - 1,
          -Infinity,
          Infinity,
          deadline,
          context,
          tables[sampleIndex],
          quiescenceTables[sampleIndex],
          quiescenceDepth,
          tuning,
        ) + bonus
      if (context.timedOut) break
      completedSamples += 1
    }
    if (context.timedOut || completedSamples !== samples.length) break
    const score = totalScore / samples.length
    if (score > bestScore) {
      bestScore = score
      bestMove = move
    }
    if (score >= 50_000) break
  }

  if (!bestMove || bestScore < FLAG_CONVERSION_SCORE_THRESHOLD) return null
  return bestMove
}
