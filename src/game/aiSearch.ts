import { getAllLegalMoves } from './moves.ts'
import { resolveCombat, teamOfSeat } from './engine.ts'
import type { GameState, Move, PieceType, Seat, Team } from './types.ts'
import type { BeliefModel } from './aiBelief.ts'
import { sampleBoardFromBelief } from './aiBelief.ts'

type Rng = () => number

const PIECE_VALUE: Record<PieceType, number> = {
  flag: 0,
  commander: 90,
  armyCommander: 70,
  divisionCommander: 50,
  brigadeCommander: 38,
  regimentCommander: 28,
  battalionCommander: 20,
  companyCommander: 14,
  platoonCommander: 9,
  engineer: 10,
  mine: 22,
  bomb: 35,
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const materialScore = (state: GameState, seat: Seat): number => {
  const team = teamOfSeat(state, seat)
  let score = 0
  for (const piece of Object.values(state.board)) {
    if (!piece) continue
    const sign = teamOfSeat(state, piece.owner) === team ? 1 : -1
    score += sign * PIECE_VALUE[piece.type]
  }
  return score
}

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

// 轻量走子：不生成战报与完整时间线，供 MCTS 快速推演
const applyFast = (state: GameState, move: Move): GameState => {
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
  }

  next.turn = nextAliveTurn(state.turn, next.eliminated)
  return next
}

// 随机走子到限定深度；终局按队伍胜负，未终局按队伍子力评估
const rollout = (start: GameState, seat: Seat, rng: Rng, depth: number): number => {
  const team = teamOfSeat(start, seat)
  let state = start
  for (let step = 0; step < depth; step += 1) {
    if (state.winner !== null) break
    const moves = getAllLegalMoves(state, state.turn)
    if (moves.length === 0) {
      state = eliminateFast(state, state.turn)
      if (state.winner !== null) break
      continue
    }
    const move = moves[Math.floor(rng() * moves.length)]
    state = applyFast(state, move)
  }
  if (state.winner !== null) {
    if (state.winner === 'draw') return 0
    return state.winner === team ? 1 : -1
  }
  return Math.tanh(materialScore(state, seat) / 60)
}

interface RootStat {
  visits: number
  value: number
}

/**
 * 确定化 UCT / MCTS：
 * 每轮从暗子信念中抽样一个可能局面，在根节点用 UCB1 选择候选着法，
 * 再随机推演到限定深度；时间预算耗尽后取访问次数最多的着法。
 */
export const chooseMcts = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
  rng: Rng,
  timeBudgetMs: number,
  maxIterations = 4000,
): Move | null => {
  const moves = getAllLegalMoves(game, seat)
  if (moves.length === 0) return null

  const determinizations = Array.from({ length: 8 }, () =>
    sampleBoardFromBelief(game, belief, rng),
  )
  const stats: RootStat[] = moves.map(() => ({ visits: 0, value: 0 }))
  const budget = Math.max(20, Math.min(timeBudgetMs, 3000))
  const deadline = now() + budget
  let iterations = 0
  let totalVisits = 0

  while (iterations < maxIterations && now() < deadline) {
    const board = determinizations[iterations % determinizations.length]
    let index = stats.findIndex((item) => item.visits === 0)
    if (index < 0) {
      const logN = Math.log(totalVisits + 1)
      let best = -Infinity
      index = 0
      stats.forEach((item, itemIndex) => {
        const ucb = item.value / item.visits + 1.2 * Math.sqrt(logN / item.visits)
        if (ucb > best) {
          best = ucb
          index = itemIndex
        }
      })
    }

    const rootState: GameState = { ...game, board }
    const value = rollout(applyFast(rootState, moves[index]), seat, rng, 24)
    stats[index].visits += 1
    stats[index].value += value
    totalVisits += 1
    iterations += 1
  }

  let bestIndex = 0
  let bestVisits = -1
  let bestAverage = -Infinity
  stats.forEach((item, index) => {
    const average = item.visits ? item.value / item.visits : -Infinity
    if (item.visits > bestVisits || (item.visits === bestVisits && average > bestAverage)) {
      bestVisits = item.visits
      bestAverage = average
      bestIndex = index
    }
  })
  return moves[bestIndex]
}
