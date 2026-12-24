import { partnerOf, teamOf } from './pieces.ts'
import type { GameState, Layout, PieceType, Seat, Team, VisibilityMode } from './types'

// 暗子使用一个合法的占位棋种，客户端 face-up 判定为 false 时不会渲染其文字；
// 这样既避免把真实棋种下发给对手，也不会破坏 PIECE_DEFS 的取值。
export const HIDDEN_PIECE_TYPE: PieceType = 'platoonCommander'

interface SeatVisibilityContext {
  eliminated?: Record<Seat, boolean>
  teams?: Record<Seat, Team>
}

const seatVisible = (
  owner: Seat,
  viewer: Seat,
  visibility: VisibilityMode,
  context?: SeatVisibilityContext,
): boolean => {
  if (visibility === 'open') return true
  if (owner === viewer) return true
  if (visibility === 'partner') {
    // 对位在四人局是队友，在对位双人局是对手；双明房间下双方都应可见
    if (owner === partnerOf(viewer)) return true
    const viewerTeam = context?.teams?.[viewer] ?? teamOf(viewer)
    const ownerTeam = context?.teams?.[owner] ?? teamOf(owner)
    if (viewerTeam === ownerTeam) return true
  }
  // 暗棋模式下自己出局后，队友的棋子对本家明牌
  if (context?.eliminated?.[viewer] && owner !== viewer) {
    const viewerTeam = context.teams?.[viewer] ?? teamOf(viewer)
    const ownerTeam = context.teams?.[owner] ?? teamOf(owner)
    if (viewerTeam === ownerTeam) return true
  }
  return false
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
): Layout => {
  if (seatVisible(owner, viewer, visibility)) return { ...layout }
  return maskLayoutPieces(layout)
}
