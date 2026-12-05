import { nodesById } from './board'
import { PIECE_DEFS, SEAT_NAMES, partnerOf } from './pieces'
import type { MoveRecord, Piece, Seat, VisibilityMode } from './types'

export const visibleSeats = (
  viewer: Seat | null,
  visibility: VisibilityMode,
): Set<Seat> | null => {
  if (viewer === null || visibility === 'open') return null
  if (visibility === 'partner') return new Set([viewer, partnerOf(viewer)])
  return new Set([viewer])
}

export const canSeePiece = (
  piece: Piece,
  viewer: Seat | null,
  visibility: VisibilityMode,
  revealedFlags: Record<Seat, boolean>,
): boolean => {
  const seats = visibleSeats(viewer, visibility)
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
): string => {
  const ownerVisible =
    viewer === null ||
    visibility === 'open' ||
    record.seat === viewer ||
    (visibility === 'partner' && record.seat === partnerOf(viewer))
  const name = names[record.seat] ?? `${SEAT_NAMES[record.seat]}玩家`
  const from = coordLabel(record.from)
  const to = coordLabel(record.to)

  if (!ownerVisible) {
    if (record.outcome === 'bothDie') return `${name} 行棋，双方同归于尽`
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
      return `${name}：${piece} ${from} → ${to}，吃掉${record.capturedType ? pieceName(record.capturedType) : '对方棋子'}`
    case 'defenderWins':
      return `${name}：${piece} ${from} → ${to}，被对方吃掉`
    case 'bothDie':
      return `${name}：${piece} ${from} → ${to}，同归于尽`
    case 'flagCaptured':
      return `${name}：${piece} 夺得军旗！`
  }
}

export const recordTouchesFlag = (record: MoveRecord): boolean => record.outcome === 'flagCaptured'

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
