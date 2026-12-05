import type { GameState, Layout, Seat, VisibilityMode } from '../game/types'

export type RoomStatus = 'setup' | 'play' | 'end'

export interface SeatInfo {
  seat: Seat
  name: string
  connected: boolean
  confirmed: boolean
}

export type ClientMessage =
  | { type: 'create'; name: string; visibility: VisibilityMode; token: string }
  | { type: 'join'; roomId: string; name: string; token: string }
  | { type: 'leave' }
  | { type: 'rename'; name: string }
  | { type: 'layout'; layout: Layout }
  | { type: 'cancel-layout' }
  | { type: 'move'; from: string; to: string }
  | { type: 'pass' }
  | { type: 'surrender' }
  | { type: 'draw' }
  | { type: 'draw-vote'; agree: boolean }
  | { type: 'restart' }

export interface Snapshot {
  type: 'snapshot'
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
  strikes: Record<Seat, number>
  deadline: number | null
  drawRequester: Seat | null
  drawVotes: Record<Seat, boolean | null>
  logs: string[]
  scores: Record<Seat, number> | null
  scoreNote: string | null
}

export type ErrorMessage = { type: 'error'; message: string }

export type ServerMessage = Snapshot | ErrorMessage
