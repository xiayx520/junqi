import type { GameState, Layout, Seat, VisibilityMode } from '../game/types'

// 规则或协议变更时递增，用于拒绝仍在运行旧代码的联机客户端
export const RULES_VERSION = 5

export const DRAW_SECONDS = 15

export type RoomStatus = 'setup' | 'play' | 'end'

export interface SeatInfo {
  seat: Seat
  name: string
  connected: boolean
  confirmed: boolean
  replaying: boolean
}

export interface SwapRequest {
  from: Seat
  to: Seat
}

export type ClientMessage =
  | { type: 'create'; name: string; visibility: VisibilityMode; token: string; version: number }
  | { type: 'join'; roomId: string; name: string; token: string; version: number }
  | { type: 'leave' }
  | { type: 'rename'; name: string }
  | { type: 'swap-request'; targetSeat: Seat }
  | { type: 'swap-response'; accept: boolean }
  | { type: 'layout'; layout: Layout }
  | { type: 'cancel-layout' }
  | { type: 'move'; from: string; to: string }
  | { type: 'pass' }
  | { type: 'surrender' }
  | { type: 'draw' }
  | { type: 'draw-vote'; agree: boolean }
  | { type: 'replay-status'; active: boolean }
  | { type: 'restart' }

export interface Snapshot {
  type: 'snapshot'
  version: number
  roomId: string
  you: Seat
  host: Seat
  status: RoomStatus
  visibility: VisibilityMode
  seats: Array<SeatInfo | null>
  layouts: Record<Seat, Layout>
  confirmed: Record<Seat, boolean>
  game: GameState | null
  timeline: GameState[] | null
  duel: boolean
  swapRequest: SwapRequest | null
  strikes: Record<Seat, number>
  deadline: number | null
  drawRequester: Seat | null
  drawVotes: Record<Seat, boolean | null>
  drawDeadline: number | null
  restartVotes: Record<Seat, boolean>
  logs: string[]
  scores: Record<Seat, number> | null
  scoreNote: string | null
}

export type ErrorMessage = { type: 'error'; message: string }

export type ServerMessage = Snapshot | ErrorMessage
