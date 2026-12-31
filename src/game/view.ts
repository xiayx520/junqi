import { nodesById } from './board.ts'
import { PIECE_DEFS, SEAT_NAMES, partnerOf, teamOf } from './pieces.ts'
import type { MoveRecord, Piece, Seat, Team, VisibilityMode } from './types'

export interface VisibilityContext {
  eliminated?: Record<Seat, boolean>
  teams?: Record<Seat, Team>
  // 联机旁观进行中：viewer=null 也不代表全知，仅保留公开信息；结算复盘时不设置
  publicOnly?: boolean
}

const teammatesOf = (seat: Seat, teams?: Record<Seat, Team>): Seat[] => {
  const team = teams?.[seat] ?? teamOf(seat)
  return ([0, 1, 2, 3] as Seat[]).filter(
    (other) => other !== seat && (teams?.[other] ?? teamOf(other)) === team,
  )
}

// 双明的可见范围：队友 + 对位座位。
// 四人局对位就是队友；对位双人局里对位是对手，但房间选择双明即表示双方明棋。
const partnerSeatsOf = (seat: Seat, teams?: Record<Seat, Team>): Seat[] => {
  const seats = new Set<Seat>([partnerOf(seat)])
  for (const teammate of teammatesOf(seat, teams)) seats.add(teammate)
  return [...seats]
}

export const visibleSeats = (
  viewer: Seat | null,
  visibility: VisibilityMode,
  context?: VisibilityContext,
): Set<Seat> | null => {
  if (visibility === 'open') return null
  if (context?.publicOnly) return new Set<Seat>()
  if (viewer === null) return null
  const seats = new Set<Seat>([viewer])
  if (visibility === 'partner') {
    for (const partner of partnerSeatsOf(viewer, context?.teams)) seats.add(partner)
  }
  // 暗棋模式下自己出局后，队友的棋子对本家明牌
  if (context?.eliminated?.[viewer]) {
    for (const teammate of teammatesOf(viewer, context.teams)) {
      seats.add(teammate)
    }
  }
  return seats
}

export const canSeePiece = (
  piece: Piece,
  viewer: Seat | null,
  visibility: VisibilityMode,
  revealedFlags: Record<Seat, boolean>,
  context?: VisibilityContext,
): boolean => {
  const seats = visibleSeats(viewer, visibility, context)
  if (seats === null) return true
  if (seats.has(piece.owner)) return true
  if (piece.type === 'flag' && revealedFlags[piece.owner]) return true
  return false
}

const coordLabel = (nodeId: string): string => {
  const node = nodesById[nodeId]
  if (!node) return nodeId
  if (node.kind === 'center') return `中${node.r + 1}-${node.c + 1}`
  if (node.seat === null) return nodeId
  return `${SEAT_NAMES[node.seat]}${node.r + 1}-${node.c + 1}`
}

const pieceName = (type: keyof typeof PIECE_DEFS) => PIECE_DEFS[type].name

export const describeRecord = (
  record: MoveRecord,
  viewer: Seat | null,
  visibility: VisibilityMode,
  names: string[],
  context?: VisibilityContext,
): string => {
  const seats = visibleSeats(viewer, visibility, context)
  const ownerVisible = seats === null || seats.has(record.seat)
  // 被吃掉的棋子是否属于当前视角可见的座位；暗棋下不能借战报公开对方棋种
  const capturedVisible =
    seats === null || (record.capturedOwner !== null && seats.has(record.capturedOwner))
  const name = names[record.seat] ?? `${SEAT_NAMES[record.seat]}玩家`
  const from = coordLabel(record.from)
  const to = coordLabel(record.to)

  if (!ownerVisible) {
    if (record.outcome === 'bothDie') {
      return `${name} 行棋，双方同归于尽${record.flagDown ? '，军旗被炸毁' : ''}`
    }
    if (record.outcome === 'attackerWins') return `${name} 行棋，吃掉一子`
    if (record.outcome === 'defenderWins') return `${name} 行棋，进攻失利`
    if (record.outcome === 'flagCaptured') return `${name} 行棋，军旗被夺`
    return `${name} 移动棋子`
  }

  const piece = pieceName(record.pieceType)
  switch (record.outcome) {
    case 'move':
      return `${name}：${piece} ${from} → ${to}`
    case 'attackerWins':
      return `${name}：${piece} ${from} → ${to}，吃掉${
        capturedVisible && record.capturedType
          ? pieceName(record.capturedType)
          : '对方棋子'
      }`
    case 'defenderWins':
      return `${name}：${piece} ${from} → ${to}，被对方吃掉`
    case 'bothDie':
      return `${name}：${piece} ${from} → ${to}，同归于尽${record.flagDown ? '，军旗被炸毁' : ''}`
    case 'flagCaptured':
      return `${name}：${piece} 夺得军旗！`
  }
}

export const recordTouchesFlag = (record: MoveRecord): boolean =>
  record.outcome === 'flagCaptured' ||
  (record.outcome === 'bothDie' && record.capturedType === 'flag')

export const flagRevealedFor = (
  seat: Seat,
  viewer: Seat | null,
  visibility: VisibilityMode,
  revealedFlags: Record<Seat, boolean>,
): boolean => {
  if (revealedFlags[seat]) return true
  if (viewer === null || visibility === 'open') return true
  if (seat === viewer) return true
  if (visibility === 'partner' && seat === partnerOf(viewer)) return true
  return false
}
