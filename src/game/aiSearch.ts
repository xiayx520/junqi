import { getAllLegalMoves } from './moves.ts'
import { resolveCombat, teamOfSeat } from './engine.ts'
import { materialEval, quickMoveScore } from './aiEval.ts'
import { openingBonus } from './aiBook.ts'
import { tacticalBonus } from './aiTactics.ts'
import { analyzeThreats } from './aiThreats.ts'
import { ENDGAME, endgameEval, isEndgame } from './aiEndgame.ts'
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

const eliminateFast = (state: GameState, seat: Seat): GameState => {
  if (state.eliminated[seat]) return state
  const next: GameState = {
    ...state,
    board: { ...state.board },
    eliminated: { ...state.eliminated, [seat]: true },
    revealedFlags: { ...state.revealedFlags },
  }
  removeOwnerPieces(next, seat)
  if (state.winner === null && teamEliminated(next, teamOfSeat(next, seat))) {
    next.winner = teamOfSeat(next, seat) === 0 ? 1 : 0
  }
  next.turn = nextAliveTurn(seat, next.eliminated)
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

  if (next.winner === null && next.noCaptureMoves >= 70) next.winner = 'draw'
  next.turn = nextAliveTurn(state.turn, next.eliminated)
  return next
}

// 推演策略：以较高概率走快速评估最好的着法，保留少量随机探索
const rolloutMove = (state: GameState, rng: Rng): Move | null => {
  const moves = getAllLegalMoves(state, state.turn)
  if (moves.length === 0) return null
  if (rng() < 0.9) {
    let best = moves[0]
    let bestScore = -Infinity
    for (const move of moves) {
      const score = quickMoveScore(state.board, move, rng)
      if (score > bestScore) {
        bestScore = score
        best = move
      }
    }
    return best
  }
  return moves[Math.floor(rng() * moves.length)]
}

// 启发式引导的推演：终局按队伍胜负，未终局按静态评估
const rollout = (
  start: GameState,
  seat: Seat,
  rng: Rng,
  depth: number,
  endgame: boolean,
): number => {
  const team = teamOfSeat(start, seat)
  let state = start
  for (let step = 0; step < depth; step += 1) {
    if (state.winner !== null) break
    const move = rolloutMove(state, rng)
    if (!move) {
      state = eliminateFast(state, state.turn)
      if (state.winner !== null) break
      continue
    }
    state = applyFast(state, move)
  }
  if (state.winner === 'draw') return 0
  if (state.winner !== null) return state.winner === team ? 100_000 : -100_000
  return endgame
    ? endgameEval(state.board, seat, start.teams)
    : materialEval(state.board, seat, start.teams)
}

interface RootStat {
  visits: number
  value: number
  prior: number
}

/**
 * 确定化 UCT / MCTS：
 * - 用启发式先验引导未访问着法的探索顺序
 * - 每轮从暗子信念抽样一个可能局面
 * - 推演不再纯随机，而是按快速评估做贪心带噪走子
 * - 时间预算耗尽后取访问次数最多的着法
 */
export const chooseMcts = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
  rng: Rng,
  timeBudgetMs: number,
  maxIterations = 4000,
  sampleBoard?: () => Board,
): Move | null => {
  const moves = getAllLegalMoves(game, seat)
  if (moves.length === 0) return null

  const endgame = isEndgame(game)
  const drawBoard = sampleBoard ?? (() => sampleBoardFromBelief(game, belief, rng))
  // 启发式先验：在信念抽样局面上用快速评估预排候选，并叠加开局库偏好
  const priorBoards = Array.from({ length: endgame ? 10 : 6 }, () => drawBoard())
  const priors = moves.map((move) => {
    let total = 0
    for (const board of priorBoards) total += quickMoveScore(board, move, () => 0)
    let prior =
      total / priorBoards.length +
      openingBonus(game, seat, move) +
      tacticalBonus(game, seat, move, belief)
    // 避免同一枚棋子在原地反复折返，减少无意义的循环
    if (
      game.record?.seat === seat &&
      game.lastMove &&
      move.from === game.lastMove.to &&
      move.to === game.lastMove.from
    ) {
      prior -= 8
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

  const determinizations = Array.from(
    { length: endgame ? ENDGAME.mctsDeterminizations : 24 },
    () => drawBoard(),
  )
  const stats: RootStat[] = moves.map((_, index) => ({
    visits: 0,
    value: 0,
    prior: priorNorm[index],
  }))

  const budget = Math.max(20, Math.min(timeBudgetMs, 3000))
  const deadline = now() + budget
  const iterationCap = endgame ? Math.max(maxIterations, ENDGAME.mctsMaxIterations) : maxIterations
  const rolloutDepth = endgame ? ENDGAME.mctsRolloutDepth : 16
  let iterations = 0
  let totalVisits = 0

  while (iterations < iterationCap && now() < deadline) {
    const board = determinizations[iterations % determinizations.length]
    let index = -1
    let bestPrior = -Infinity
    stats.forEach((stat, itemIndex) => {
      if (stat.visits === 0 && stat.prior > bestPrior) {
        bestPrior = stat.prior
        index = itemIndex
      }
    })
    if (index < 0) {
      const logN = Math.log(totalVisits + 1)
      let best = -Infinity
      stats.forEach((stat, itemIndex) => {
        const q = stat.value / stat.visits
        const explore = 130 * Math.sqrt(logN / stat.visits)
        const priorTerm = (2.2 * stat.prior) / (1 + stat.visits)
        const ucb = q + explore + priorTerm
        if (ucb > best) {
          best = ucb
          index = itemIndex
        }
      })
    }

    const rootState: GameState = { ...game, board }
    const value = rollout(
      applyFast(rootState, moves[index]),
      seat,
      rng,
      rolloutDepth,
      endgame,
    )
    stats[index].visits += 1
    stats[index].value += value
    totalVisits += 1
    iterations += 1
  }

  let bestIndex = 0
  let bestVisits = -1
  let bestAverage = -Infinity
  stats.forEach((stat, index) => {
    const average = stat.visits ? stat.value / stat.visits : -Infinity
    if (stat.visits > bestVisits || (stat.visits === bestVisits && average > bestAverage)) {
      bestVisits = stat.visits
      bestAverage = average
      bestIndex = index
    }
  })
  return moves[bestIndex]
}
