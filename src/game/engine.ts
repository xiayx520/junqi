import { boardFromLayouts, nodesById } from './board.ts'
import { partnerOf, teamOf } from './pieces.ts'
import { hasAnyLegalMove } from './moves.ts'
import type {
  Board,
  CombatOutcome,
  GameState,
  Layout,
  Move,
  MoveRecord,
  Piece,
  Seat,
  Team,
} from './types'

export interface ApplyResult {
  state: GameState
  record: MoveRecord
}

const emptyRecordSet = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })

const emptyEliminated = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })

export const createGame = (
  layouts: Record<Seat, Layout>,
  teams?: Record<Seat, Team>,
): GameState => ({
  board: boardFromLayouts(layouts),
  turn: 0,
  moveCount: 0,
  noCaptureMoves: 0,
  eliminated: emptyEliminated(),
  revealedFlags: emptyRecordSet(),
  winner: null,
  lastMove: null,
  record: null,
  ...(teams ? { teams } : {}),
})

export const teamOfSeat = (state: GameState, seat: Seat): Team =>
  state.teams?.[seat] ?? teamOf(seat)

const removePlayerPieces = (board: Board, seat: Seat) => {
  for (const node of Object.values(nodesById)) {
    if (board[node.id]?.owner === seat) board[node.id] = null
  }
}

const teamEliminated = (state: GameState, team: Team): boolean => {
  for (const seat of [0, 1, 2, 3] as const) {
    if (teamOfSeat(state, seat) === team && !state.eliminated[seat]) return false
  }
  return true
}

const eliminatePlayer = (state: GameState, seat: Seat) => {
  if (state.eliminated[seat]) return
  state.eliminated[seat] = true
  removePlayerPieces(state.board, seat)
  const team = teamOfSeat(state, seat)
  if (teamEliminated(state, team)) {
    state.winner = (team === 0 ? 1 : 0) as Team
  }
}

const nextAliveSeat = (turn: Seat, eliminated: Record<Seat, boolean>): Seat | null => {
  for (let step = 1; step <= 4; step += 1) {
    const seat = ((turn + step) % 4) as Seat
    if (!eliminated[seat]) return seat
  }
  return null
}

const settleTurn = (state: GameState) => {
  if (state.winner !== null) return
  let guard = 0
  while (guard < 8) {
    guard += 1
    const next = nextAliveSeat(state.turn, state.eliminated)
    if (next === null) return
    state.turn = next
    if (hasAnyLegalMove(state, next)) return
    eliminatePlayer(state, next)
    if (state.winner !== null) return
  }
}

const RANK: Record<string, number> = {
  commander: 9,
  armyCommander: 8,
  divisionCommander: 7,
  brigadeCommander: 6,
  regimentCommander: 5,
  battalionCommander: 4,
  companyCommander: 3,
  platoonCommander: 2,
  engineer: 1,
}

const rankOf = (type: string): number => RANK[type] ?? 0

export const resolveCombat = (
  attacker: Piece,
  defender: Piece | null,
): { outcome: CombatOutcome; attackerDies: boolean; defenderDies: boolean } => {
  if (!defender) return { outcome: 'move', attackerDies: false, defenderDies: false }
  // 炸弹与任何棋子（包括军旗）同归于尽，必须先于夺旗判定
  if (attacker.type === 'bomb' || defender.type === 'bomb') {
    return { outcome: 'bothDie', attackerDies: true, defenderDies: true }
  }
  if (defender.type === 'flag') {
    return { outcome: 'flagCaptured', attackerDies: false, defenderDies: true }
  }
  if (defender.type === 'mine') {
    if (attacker.type === 'engineer') {
      return { outcome: 'attackerWins', attackerDies: false, defenderDies: true }
    }
    return { outcome: 'defenderWins', attackerDies: true, defenderDies: false }
  }

  const attackerRank = rankOf(attacker.type)
  const defenderRank = rankOf(defender.type)
  if (attackerRank > defenderRank) {
    return { outcome: 'attackerWins', attackerDies: false, defenderDies: true }
  }
  if (attackerRank < defenderRank) {
    return { outcome: 'defenderWins', attackerDies: true, defenderDies: false }
  }
  return { outcome: 'bothDie', attackerDies: true, defenderDies: true }
}

export const cloneGame = (state: GameState): GameState => structuredClone(state)

// 投降或跳过/超时累计达 5 次：该家判负撤子，队友继续作战
export const eliminateSeat = (state: GameState, seat: Seat): GameState => {
  const next = cloneGame(state)
  if (next.eliminated[seat]) return next
  eliminatePlayer(next, seat)
  if (next.winner === null) {
    next.turn = seat
    settleTurn(next)
  }
  return next
}

// 当前玩家跳过本回合：轮到下一家，并顺带处理无棋可走的玩家
export const advanceTurnFrom = (state: GameState, seat: Seat): GameState => {
  const next = cloneGame(state)
  next.turn = seat
  settleTurn(next)
  return next
}

export const applyMove = (state: GameState, move: Move): ApplyResult => {
  const next: GameState = cloneGame(state)
  const board = next.board
  const piece = board[move.from]
  if (!piece) throw new Error('起点没有棋子')
  const defender = board[move.to]
  const result = resolveCombat(piece, defender)

  const capturedType = result.defenderDies ? (defender?.type ?? null) : null
  const capturedOwner = result.defenderDies ? (defender?.owner ?? null) : null
  const flagDown = result.defenderDies && defender?.type === 'flag'
  const commanderDown =
    (result.defenderDies && defender?.type === 'commander') ||
    (result.attackerDies && piece.type === 'commander')

  if (result.outcome === 'move') {
    board[move.to] = piece
    board[move.from] = null
  } else if (result.outcome === 'flagCaptured' && defender) {
    board[move.to] = piece
    board[move.from] = null
    eliminatePlayer(next, defender.owner)
  } else if (result.outcome === 'attackerWins' && defender) {
    board[move.to] = piece
    board[move.from] = null
    if (defender.type === 'commander') next.revealedFlags[defender.owner] = true
  } else if (result.outcome === 'defenderWins' && defender) {
    board[move.from] = null
    if (piece.type === 'commander') next.revealedFlags[piece.owner] = true
  } else if (result.outcome === 'bothDie' && defender) {
    board[move.from] = null
    board[move.to] = null
    if (defender.type === 'commander') next.revealedFlags[defender.owner] = true
    if (piece.type === 'commander') next.revealedFlags[piece.owner] = true
    // 炸弹炸毁军旗：军旗与炸弹一起消失，军旗方全军覆没
    if (defender.type === 'flag') eliminatePlayer(next, defender.owner)
  }

  const capturedSomething = result.outcome !== 'move'
  next.noCaptureMoves = capturedSomething ? 0 : next.noCaptureMoves + 1
  next.moveCount += 1
  next.lastMove = move
  next.record = {
    index: next.moveCount,
    seat: piece.owner,
    from: move.from,
    to: move.to,
    pieceType: piece.type,
    pieceId: piece.id,
    capturedType,
    capturedOwner,
    outcome: result.outcome,
    commanderDown,
    flagDown,
  }

  if (next.winner === null && next.noCaptureMoves >= 70) {
    // 先结算下一家无子可走淘汰与胜负；若未分出胜负再按 70 步判和。
    // 没有需要淘汰的座位时保持原回合座位，避免和棋额外推进回合。
    const nextAlive = nextAliveSeat(next.turn, next.eliminated)
    if (nextAlive !== null && !hasAnyLegalMove(next, nextAlive)) {
      settleTurn(next)
      if (next.winner === null) next.winner = 'draw'
    } else {
      next.winner = 'draw'
    }
  } else if (next.winner === null) {
    settleTurn(next)
  }

  return { state: next, record: next.record as MoveRecord }
}

export const nextSeatOf = (seat: Seat): Seat => ((seat + 1) % 4) as Seat
export const partnerSeat = partnerOf
