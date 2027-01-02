import type { ReplayEventKind } from '../game/replayAnalysis'
import type { GameState, Layout, Seat, VisibilityMode } from '../game/types'

// 规则或协议变更时递增，用于拒绝仍在运行旧代码的联机客户端
export const RULES_VERSION = 10

// 复盘事件：跳过、超时、求和等非走子操作，step 对应当前对局 timeline 步号
// seat/kind 为服务端下发的稳定归属字段；旧数据与旧客户端可能缺失，消费侧回退文本推断
export interface ReplayEventRecord {
  step: number
  text: string
  seat?: Seat | null
  kind?: ReplayEventKind
}

export const DRAW_SECONDS = 15

export type RoomStatus = 'setup' | 'play' | 'end'

export interface SeatInfo {
  seat: Seat
  name: string
  connected: boolean
  confirmed: boolean
  replaying: boolean
}

export interface PlayerInfo {
  seat: Seat
  name: string
}

export interface SpectatorInfo {
  name: string
  connected: boolean
}

export interface ChatMessage {
  id: number
  seat: Seat | null
  name: string
  text: string
  time: number
}

export interface RoomSummary {
  id: string
  status: RoomStatus
  visibility: VisibilityMode
  host: string
  players: number
  spectators: number
  duel: boolean
}

export interface SwapRequest {
  from: Seat
  to: Seat
}

export type ClientMessage = (
  | { type: 'create'; name: string; visibility: VisibilityMode; token: string; version: number }
  | {
      type: 'join'
      roomId: string
      name: string
      token: string
      version: number
      spectate?: boolean
    }
  | { type: 'leave' }
  | { type: 'rooms' }
  | { type: 'chat'; text: string }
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
  | { type: 'takeover'; seat: Seat; enabled: boolean }
  | { type: 'restart' }
) & { actionId?: string }

export interface Snapshot {
  type: 'snapshot'
  version: number
  roomId: string
  // 旁观者的 you 为 null
  you: Seat | null
  host: Seat
  status: RoomStatus
  visibility: VisibilityMode
  seats: Array<SeatInfo | null>
  // 本局开局时的全部参战方（含结算前已逃跑 / 退出的座位），用于结算表展示完整名单
  matchParticipants?: PlayerInfo[]
  spectators: SpectatorInfo[]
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
  // 掉线座位是否由 AI 代管
  takeover: Record<Seat, boolean>
  // 服务端下发的最新座位令牌；客户端持久化后用于重连
  yourToken: string | null
  chat: ChatMessage[]
  logs: string[]
  // 完整复盘事件，随服务端操作序列归档，旁观者与后加入玩家也能看到跳过、超时、求和等记录
  replayEvents: ReplayEventRecord[]
  scores: Record<Seat, number> | null
  scoreNote: string | null
}

export type ErrorMessage = {
  type: 'error'
  message: string
  code?: 'session-replaced' | (string & {})
}
export type RoomListMessage = { type: 'room-list'; rooms: RoomSummary[] }

export type ServerMessage = Snapshot | ErrorMessage | RoomListMessage
