import { nodesById } from './board'
import { resolveCombat } from './engine'
import { getAllLegalMoves } from './moves'
import { PIECE_DEFS, teamOf } from './pieces'
import { canSeePiece } from './view'
import type {
  Board,
  GameState,
  Move,
  Piece,
  PieceType,
  Seat,
  VisibilityMode,
} from './types'

// 单机模式：玩家固定执下方，其余三方由电脑控制
export const HUMAN_SEAT: Seat = 0
export const AI_MOVE_DELAY_MS = 1500

const SAMPLE_COUNT = 8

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

type Rng = () => number

const shuffle = <T,>(items: T[], rng: Rng): T[] => {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

// 找出 AI 在当前明暗模式下看不见的棋子，按所属座位分组
const collectHidden = (
  game: GameState,
  viewer: Seat,
  visibility: VisibilityMode,
): Map<Seat, string[]> => {
  const hidden = new Map<Seat, string[]>()
  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (!piece) continue
    if (canSeePiece(piece, viewer, visibility, game.revealedFlags)) continue
    const list = hidden.get(piece.owner) ?? []
    list.push(nodeId)
    hidden.set(piece.owner, list)
  }
  return hidden
}

// 用公开的棋子总数减去已确认的棋子，得到暗子的候选棋种池
const buildPool = (game: GameState, seat: Seat, hidden: Set<string>): PieceType[] => {
  const known: Record<string, number> = {}
  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (!piece || piece.owner !== seat || hidden.has(nodeId)) continue
    known[piece.type] = (known[piece.type] ?? 0) + 1
  }
  const pool: PieceType[] = []
  for (const type of Object.keys(PIECE_DEFS) as PieceType[]) {
    const remaining = PIECE_DEFS[type].count - (known[type] ?? 0)
    for (let i = 0; i < remaining; i += 1) pool.push(type)
  }
  return pool
}

// 随机补全一个“可能的真实局面”，AI 只在这个局面里推演，不读取暗子真实棋种
const sampleBoard = (
  game: GameState,
  hidden: Map<Seat, string[]>,
  rng: Rng,
): Board => {
  const board: Board = { ...game.board }
  for (const [seat, nodeIds] of hidden) {
    const nodeSet = new Set(nodeIds)
    const pool = shuffle(buildPool(game, seat, nodeSet), rng)
    // 军旗不可移动，只可能在大本营；暗棋抽样时把它约束到隐藏的大本营，
    // 避免把前沿任意一枚暗子误判成军旗而盲目进攻
    const flagIndex = pool.indexOf('flag')
    let flagNode: string | null = null
    if (flagIndex >= 0) {
      pool.splice(flagIndex, 1)
      const hq = nodeIds.filter((nodeId) => nodesById[nodeId]?.kind === 'hq')
      const candidates = hq.length ? hq : nodeIds
      flagNode = candidates[Math.floor(rng() * candidates.length)] ?? null
      if (flagNode) {
        board[flagNode] = { ...(game.board[flagNode] as Piece), type: 'flag' }
      }
    }
    const rest = flagNode ? nodeIds.filter((nodeId) => nodeId !== flagNode) : nodeIds
    rest.forEach((nodeId, index) => {
      const piece = game.board[nodeId] as Piece
      const sampled =
        pool[index] ?? pool[Math.floor(rng() * Math.max(pool.length, 1))] ?? 'engineer'
      board[nodeId] = { ...piece, type: sampled }
    })
  }
  return board
}

interface Simulation {
  board: Board
  flagCaptured: boolean
}

const simulateMove = (board: Board, move: Move): Simulation => {
  const next: Board = { ...board }
  const attacker = next[move.from]
  if (!attacker) return { board: next, flagCaptured: false }
  const defender = next[move.to]
  const result = resolveCombat(attacker, defender)

  switch (result.outcome) {
    case 'move':
      next[move.to] = attacker
      next[move.from] = null
      break
    case 'flagCaptured':
      next[move.to] = attacker
      next[move.from] = null
      return { board: next, flagCaptured: true }
    case 'attackerWins':
      next[move.to] = attacker
      next[move.from] = null
      break
    case 'defenderWins':
      next[move.from] = null
      break
    case 'bothDie':
      next[move.from] = null
      next[move.to] = null
      break
  }
  return { board: next, flagCaptured: false }
}

const evaluateBoard = (board: Board, seat: Seat, flagCaptured: boolean): number => {
  if (flagCaptured) return 1_000_000
  const team = teamOf(seat)
  let score = 0
  for (const [nodeId, piece] of Object.entries(board)) {
    if (!piece) continue
    const sign = teamOf(piece.owner) === team ? 1 : -1
    score += sign * PIECE_VALUE[piece.type]
    // 行营是安全岛，鼓励己方棋子占住行营，也避免随意离开
    if (nodesById[nodeId]?.kind === 'camp') score += sign * 4
  }
  return score
}

/**
 * 为指定座位选择一步棋。
 *
 * 暗棋不会被直接读取：对不可见棋子按公开剩余棋种随机抽样，
 * 在多个可能局面中分别推演候选着法，再取平均分最高的着法。
 */
export const chooseAiMove = (
  game: GameState,
  seat: Seat,
  visibility: VisibilityMode,
  rng: Rng = Math.random,
): Move | null => {
  if (game.winner !== null) return null
  const moves = getAllLegalMoves(game, seat)
  if (moves.length === 0) return null

  const hidden = collectHidden(game, seat, visibility)
  const sampleCount = hidden.size > 0 ? SAMPLE_COUNT : 1
  const samples: Board[] = []
  for (let i = 0; i < sampleCount; i += 1) {
    samples.push(sampleBoard(game, hidden, rng))
  }

  let bestScore = -Infinity
  let bestMoves: Move[] = []

  for (const move of moves) {
    let total = 0
    for (const sample of samples) {
      const simulation = simulateMove(sample, move)
      total += evaluateBoard(simulation.board, seat, simulation.flagCaptured)
    }
    let score = total / samples.length

    // 避免同一枚棋子在原地反复折返
    if (
      game.record?.seat === seat &&
      game.lastMove &&
      move.from === game.lastMove.to &&
      move.to === game.lastMove.from
    ) {
      score -= 15
    }
    if (nodesById[move.to]?.kind === 'camp') score += 3
    if (nodesById[move.to]?.kind === 'center') score += 0.6
    // 近似着法之间保留少量随机性，避免每局完全相同的走法
    score += rng() * 0.8

    if (score > bestScore) {
      bestScore = score
      bestMoves = [move]
    } else if (Math.abs(score - bestScore) < 1e-9) {
      bestMoves.push(move)
    }
  }

  return bestMoves[Math.floor(rng() * bestMoves.length)] ?? moves[0]
}
