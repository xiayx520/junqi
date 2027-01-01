import { visibleSeats, type VisibilityContext } from './view.ts'
import type { GameState, Layout, PieceType, Seat, VisibilityMode } from './types'

// 暗子使用独立的占位棋种，客户端 face-up 判定为 false 时不会渲染其文字；
// 它不在 PIECE_ORDER / 真实阵型中，因此不会与任何真实棋种重合而被反推出棋种。
export const HIDDEN_PIECE_TYPE: PieceType = 'hidden'

const seatVisible = (
  owner: Seat,
  viewer: Seat,
  visibility: VisibilityMode,
  context?: VisibilityContext,
): boolean => {
  const seats = visibleSeats(viewer, visibility, context)
  return seats === null || seats.has(owner)
}

// 按接收者座位裁剪对局：隐藏暗子的真实棋种，并清理战报里可能泄露的吃子信息。
export const maskGameFor = (
  game: GameState,
  viewer: Seat,
  visibility: VisibilityMode,
): GameState => {
  const next = structuredClone(game)
  if (visibility === 'open') return next

  for (const [nodeId, piece] of Object.entries(next.board)) {
    if (!piece) continue
    if (seatVisible(piece.owner, viewer, visibility, game)) continue
    // 司令阵亡后军旗位置公开，只公开「它是军旗」这一事实
    if (piece.type === 'flag' && game.revealedFlags[piece.owner]) continue
    next.board[nodeId] = { ...piece, type: HIDDEN_PIECE_TYPE }
  }

  if (next.record) {
    const record = next.record
    const ownerVisible = seatVisible(record.seat, viewer, visibility, game)
    const capturedVisible =
      record.capturedOwner === null
        ? true
        : seatVisible(record.capturedOwner, viewer, visibility, game) ||
          (record.capturedType === 'flag' && game.revealedFlags[record.capturedOwner])
    next.record = {
      ...record,
      pieceType: ownerVisible ? record.pieceType : HIDDEN_PIECE_TYPE,
      capturedType: capturedVisible ? record.capturedType : null,
      capturedOwner: record.capturedOwner,
    }
  }

  return next
}

// 对局进行中的旁观者不代表任何座位，只能看到公开落点、公开军旗与脱敏战报。
export const maskGameForPublic = (
  game: GameState,
  visibility: VisibilityMode,
): GameState => {
  const next = structuredClone(game)
  if (visibility === 'open') return next

  for (const [nodeId, piece] of Object.entries(next.board)) {
    if (!piece) continue
    if (piece.type === 'flag' && game.revealedFlags[piece.owner]) continue
    next.board[nodeId] = { ...piece, type: HIDDEN_PIECE_TYPE }
  }

  if (next.record) {
    const capturedType =
      next.record.capturedType === 'flag' &&
      next.record.capturedOwner !== null &&
      game.revealedFlags[next.record.capturedOwner]
        ? 'flag'
        : null
    next.record = {
      ...next.record,
      pieceType: HIDDEN_PIECE_TYPE,
      capturedType,
    }
  }
  return next
}

// 布阵阶段统一使用翻面占位，避免其他玩家根据已提交的阵型调整自己的布局
export const maskLayoutPieces = (layout: Layout): Layout => {
  const masked: Layout = {}
  for (const [nodeId] of Object.entries(layout)) {
    masked[nodeId] = HIDDEN_PIECE_TYPE
  }
  return masked
}

// 布阵阶段同样按座位裁剪：只把自己的阵型下发为真实棋种，其余家保留落点占位。
export const maskLayoutFor = (
  layout: Layout,
  owner: Seat,
  viewer: Seat,
  visibility: VisibilityMode,
  context?: VisibilityContext,
): Layout => {
  if (seatVisible(owner, viewer, visibility, context)) return { ...layout }
  return maskLayoutPieces(layout)
}
