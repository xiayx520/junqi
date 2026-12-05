import {
  advanceTurnFrom,
  applyMove,
  cloneGame,
  createGame,
  eliminateSeat,
} from '../src/game/engine'
import { findMovePath, getLegalMoves } from '../src/game/moves'
import { maskGameFor, maskLayoutFor } from '../src/game/mask'
import { SEAT_NAMES } from '../src/game/pieces'
import { validateLayout } from '../src/game/setup'
import { computeScores } from '../src/game/levels'
import type { GameState, Layout, Seat, VisibilityMode } from '../src/game/types'
import type { RoomStatus, SeatInfo, Snapshot } from '../src/net/protocol'

export const TURN_MS = 30_000
const MAX_LOGS = 200

export interface SeatSlot {
  token: string
  name: string
  connected: boolean
}

export interface JunqiRoom {
  id: string
  hostToken: string
  visibility: VisibilityMode
  status: RoomStatus
  seats: Array<SeatSlot | null>
  layouts: Record<Seat, Layout>
  confirmed: Record<Seat, boolean>
  game: GameState | null
  timeline: GameState[]
  strikes: Record<Seat, number>
  deadline: number | null
  drawRequester: Seat | null
  drawVotes: Record<Seat, boolean | null>
  logs: string[]
  scores: Record<Seat, number> | null
  scoreNote: string | null
}

const SEATS: Seat[] = [0, 1, 2, 3]

const emptySeats = (): Array<SeatSlot | null> => [null, null, null, null]
const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })
const emptyConfirmed = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })
const emptyStrikes = (): Record<Seat, number> => ({ 0: 0, 1: 0, 2: 0, 3: 0 })
const emptyVotes = (): Record<Seat, boolean | null> => ({ 0: null, 1: null, 2: null, 3: null })

const pushLog = (room: JunqiRoom, line: string) => {
  room.logs.push(line)
  if (room.logs.length > MAX_LOGS) room.logs = room.logs.slice(-MAX_LOGS)
}

const nameOf = (room: JunqiRoom, seat: Seat): string =>
  room.seats[seat]?.name ?? `${SEAT_NAMES[seat]}玩家`

const nameTaken = (room: JunqiRoom, name: string, exceptSeat: Seat | null = null): boolean => {
  const normalized = name.trim().toLocaleLowerCase()
  return SEATS.some((seat) => {
    if (seat === exceptSeat) return false
    return room.seats[seat]?.name.trim().toLocaleLowerCase() === normalized
  })
}

export const seatOfToken = (room: JunqiRoom, token: string): Seat | null => {
  for (const seat of SEATS) {
    if (room.seats[seat]?.token === token) return seat
  }
  return null
}

export const hostSeatOf = (room: JunqiRoom): Seat => {
  const seat = seatOfToken(room, room.hostToken)
  return seat ?? 0
}

export const createRoom = (
  id: string,
  token: string,
  name: string,
  visibility: VisibilityMode,
): JunqiRoom => {
  const room: JunqiRoom = {
    id,
    hostToken: token,
    visibility,
    status: 'setup',
    seats: emptySeats(),
    layouts: emptyLayouts(),
    confirmed: emptyConfirmed(),
    game: null,
    timeline: [],
    strikes: emptyStrikes(),
    deadline: null,
    drawRequester: null,
    drawVotes: emptyVotes(),
    logs: [`房间 ${id} 已创建，进入房间即可布阵`],
    scores: null,
    scoreNote: null,
  }
  room.seats[0] = { token, name, connected: true }
  return room
}

export type JoinResult = { ok: true; seat: Seat } | { ok: false; error: string }

export const joinRoom = (room: JunqiRoom, token: string, name: string): JoinResult => {
  const existing = seatOfToken(room, token)
  if (existing !== null) {
    if (nameTaken(room, name, existing)) {
      return { ok: false, error: '昵称已被其他玩家使用，请换一个昵称' }
    }
    const slot = room.seats[existing] as SeatSlot
    slot.name = name
    slot.connected = true
    return { ok: true, seat: existing }
  }
  if (room.status !== 'setup') return { ok: false, error: '房间已开局，暂时无法加入' }
  if (nameTaken(room, name)) {
    return { ok: false, error: '昵称已被其他玩家使用，请换一个昵称' }
  }
  const seat = room.seats.findIndex((slot) => slot === null)
  if (seat < 0) return { ok: false, error: '房间已满' }
  room.seats[seat] = { token, name, connected: true }
  pushLog(room, `${name} 加入房间，开始布阵`)
  return { ok: true, seat: seat as Seat }
}

export const markConnected = (room: JunqiRoom, token: string, connected: boolean) => {
  const seat = seatOfToken(room, token)
  if (seat === null) return
  const slot = room.seats[seat] as SeatSlot
  if (slot.connected === connected) return
  slot.connected = connected
  if (!connected) pushLog(room, `${slot.name} 掉线，座位将保留`)
}

// 房主离开或掉线时，把房主权限交给下一位在线玩家
export const ensureHost = (room: JunqiRoom) => {
  const host = seatOfToken(room, room.hostToken)
  if (host !== null && room.seats[host]?.connected) return
  for (const seat of SEATS) {
    const slot = room.seats[seat]
    if (slot?.connected) {
      room.hostToken = slot.token
      return
    }
  }
  for (const seat of SEATS) {
    const slot = room.seats[seat]
    if (slot) {
      room.hostToken = slot.token
      return
    }
  }
}

export const leaveRoom = (room: JunqiRoom, token: string) => {
  const seat = seatOfToken(room, token)
  if (seat === null) return
  const slot = room.seats[seat] as SeatSlot
  if (room.status === 'setup') {
    room.seats[seat] = null
    pushLog(room, `${slot.name} 离开房间`)
  } else {
    slot.connected = false
    pushLog(room, `${slot.name} 离开对局，座位保留`)
  }
  ensureHost(room)
}

// 改名：进入房间后仍可调整昵称，避免多人都显示默认昵称
export const renameSeat = (room: JunqiRoom, token: string, name: string): string | null => {
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  const slot = room.seats[seat] as SeatSlot
  const next = name.trim().slice(0, 8)
  if (!next) return '昵称不能为空'
  if (next === slot.name) return null
  if (nameTaken(room, next, seat)) return '昵称已被其他玩家使用，请换一个昵称'
  const previous = slot.name
  slot.name = next
  pushLog(room, `${previous} 改名为 ${next}`)
  return null
}

const allConfirmed = (room: JunqiRoom) =>
  SEATS.every((seat) => room.seats[seat] !== null && room.confirmed[seat])

const beginGame = (room: JunqiRoom) => {
  room.status = 'play'
  room.game = createGame(room.layouts)
  room.timeline = [cloneGame(room.game)]
  room.strikes = emptyStrikes()
  room.deadline = Date.now() + TURN_MS
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.scores = null
  room.scoreNote = null
  pushLog(room, `四家布阵完成，对局开始，由 ${nameOf(room, room.game.turn)} 先走`)
}

export const submitLayout = (
  room: JunqiRoom,
  token: string,
  layout: Layout,
): string | null => {
  if (room.status !== 'setup') return '当前不在布阵阶段'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (room.confirmed[seat]) return '你的阵型已经提交'
  const errors = validateLayout(seat, layout)
  if (errors.length) return errors[0].message
  room.layouts[seat] = { ...layout }
  room.confirmed[seat] = true
  pushLog(room, `${nameOf(room, seat)} 完成调度`)
  if (allConfirmed(room)) beginGame(room)
  return null
}

// 取消调度：保留已摆好的阵型，但恢复为可继续调整的未提交状态
export const cancelLayout = (room: JunqiRoom, token: string): string | null => {
  if (room.status !== 'setup') return '对局已经开始，无法取消调度'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (!room.confirmed[seat]) return null
  room.confirmed[seat] = false
  pushLog(room, `${nameOf(room, seat)} 取消调度`)
  return null
}

const finishRoom = (room: JunqiRoom) => {
  const game = room.game
  if (!game || game.winner === null) return
  room.status = 'end'
  room.deadline = null
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  const { scores, note } = computeScores(game.winner, game.moveCount)
  room.scores = scores
  room.scoreNote = note
  if (game.winner === 'draw') {
    pushLog(room, `本局和棋。${note}`)
  } else {
    const seats = game.winner === 0 ? [0, 2] : [1, 3]
    pushLog(room, `${nameOf(room, seats[0] as Seat)}、${nameOf(room, seats[1] as Seat)} 一方获胜。${note}`)
  }
}

const advanceRoom = (room: JunqiRoom) => {
  room.timeline.push(cloneGame(room.game as GameState))
  if ((room.game as GameState).winner !== null) {
    finishRoom(room)
    return
  }
  room.deadline = Date.now() + TURN_MS
  room.drawRequester = null
  room.drawVotes = emptyVotes()
}

const eliminatedMessage = (room: JunqiRoom, before: Record<Seat, boolean>, except: Seat) => {
  if (!room.game) return
  for (const seat of SEATS) {
    if (seat !== except && room.game.eliminated[seat] && !before[seat]) {
      pushLog(room, `${nameOf(room, seat)} 出局`)
    }
  }
}

export const roomMove = (
  room: JunqiRoom,
  token: string,
  from: string,
  to: string,
): string | null => {
  if (room.status !== 'play' || !room.game) return '对局尚未开始'
  if (room.game.winner !== null) return '对局已结束'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (room.game.turn !== seat) return '还没轮到你行动'
  const piece = room.game.board[from]
  if (!piece || piece.owner !== seat) return '只能移动自己的棋子'
  if (!getLegalMoves(room.game, from).some((move) => move.to === to)) {
    return '该走法不符合规则'
  }
  const path = findMovePath(room.game, from, to)
  const result = applyMove(room.game, { from, to, path })
  room.game = result.state
  advanceRoom(room)
  return null
}

const passBySeat = (room: JunqiRoom, seat: Seat, reason: 'skip' | 'timeout'): string | null => {
  if (room.status !== 'play' || !room.game) return '对局尚未开始'
  if (room.game.turn !== seat) return '还没轮到你行动'
  const count = (room.strikes[seat] ?? 0) + 1
  room.strikes[seat] = count
  const before = { ...room.game.eliminated }
  const name = nameOf(room, seat)
  const label = reason === 'timeout' ? '超时' : '跳过'

  if (count >= 5) {
    room.game = eliminateSeat(room.game, seat)
    pushLog(room, `${name} ${label}累计达到 5 次，判负`)
  } else {
    room.game = advanceTurnFrom(room.game, seat)
    pushLog(room, `${name} ${reason === 'timeout' ? '超时未行动' : '选择跳过'}（${count}/5）`)
  }
  eliminatedMessage(room, before, seat)
  advanceRoom(room)
  return null
}

export const roomPass = (
  room: JunqiRoom,
  token: string,
  reason: 'skip' | 'timeout',
): string | null => {
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  return passBySeat(room, seat, reason)
}

export const roomSurrender = (room: JunqiRoom, token: string): string | null => {
  if (room.status !== 'play' || !room.game) return '对局尚未开始'
  if (room.game.winner !== null) return '对局已结束'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (room.game.turn !== seat) return '只能在自己回合投降'
  if (room.game.eliminated[seat]) return '你已经出局'
  const before = { ...room.game.eliminated }
  room.game = eliminateSeat(room.game, seat)
  pushLog(room, `${nameOf(room, seat)} 投降，退出本局`)
  eliminatedMessage(room, before, seat)
  advanceRoom(room)
  return null
}

export const requestRoomDraw = (room: JunqiRoom, token: string): string | null => {
  if (room.status !== 'play' || !room.game) return '对局尚未开始'
  if (room.game.winner !== null) return '对局已结束'
  if (room.drawRequester !== null) return '已有求和请求正在等待回应'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (room.game.eliminated[seat]) return '你已经出局'
  room.drawRequester = seat
  room.drawVotes = emptyVotes()
  pushLog(room, `${nameOf(room, seat)} 请求求和，等待其他玩家同意`)
  return null
}

export const voteRoomDraw = (
  room: JunqiRoom,
  token: string,
  agree: boolean,
): string | null => {
  if (room.status !== 'play' || !room.game) return '对局尚未开始'
  if (room.drawRequester === null) return '当前没有求和请求'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (seat === room.drawRequester) return '不能给自己的求和投票'
  if (room.game.eliminated[seat]) return '你已经出局'
  room.drawVotes[seat] = agree

  const voters = SEATS.filter(
    (item) => item !== room.drawRequester && !room.game?.eliminated[item],
  )
  if (voters.some((item) => room.drawVotes[item] === null)) return null

  if (voters.every((item) => room.drawVotes[item] === true)) {
    const next = cloneGame(room.game)
    next.winner = 'draw'
    room.game = next
    room.timeline.push(cloneGame(next))
    room.deadline = null
    finishRoom(room)
  } else {
    room.drawRequester = null
    room.drawVotes = emptyVotes()
    pushLog(room, '求和请求被拒绝')
  }
  return null
}

export const timeoutRoom = (room: JunqiRoom): boolean => {
  if (room.status !== 'play' || !room.game || room.deadline === null) return false
  if (Date.now() < room.deadline) return false
  passBySeat(room, room.game.turn, 'timeout')
  return true
}

export const restartRoom = (room: JunqiRoom, token: string): string | null => {
  if (token !== room.hostToken) return '只有房主可以重新开局'
  if (room.status === 'setup') return '当前已经在布阵阶段'
  room.status = 'setup'
  room.layouts = emptyLayouts()
  room.confirmed = emptyConfirmed()
  room.game = null
  room.timeline = []
  room.strikes = emptyStrikes()
  room.deadline = null
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.scores = null
  room.scoreNote = null
  pushLog(room, '房主重新开局，请各家重新布阵')
  return null
}

export const buildSnapshot = (room: JunqiRoom, viewer: Seat): Snapshot => {
  const seats: Array<SeatInfo | null> = room.seats.map((slot, index) => {
    if (!slot) return null
    return {
      seat: index as Seat,
      name: slot.name,
      connected: slot.connected,
      confirmed: room.confirmed[index as Seat],
    }
  })

  const layouts = emptyLayouts()
  for (const seat of SEATS) {
    const layout = room.layouts[seat]
    if (!layout || Object.keys(layout).length === 0) continue
    layouts[seat] =
      room.status === 'end'
        ? { ...layout }
        : maskLayoutFor(layout, seat, viewer, room.visibility)
  }

  const game =
    room.game === null
      ? null
      : room.status === 'end'
        ? cloneGame(room.game)
        : maskGameFor(room.game, viewer, room.visibility)

  return {
    type: 'snapshot',
    roomId: room.id,
    you: viewer,
    host: hostSeatOf(room),
    status: room.status,
    visibility: room.visibility,
    seats,
    layouts,
    confirmed: { ...room.confirmed },
    game,
    timeline: room.status === 'end' ? room.timeline : null,
    strikes: { ...room.strikes },
    deadline: room.deadline,
    drawRequester: room.drawRequester,
    drawVotes: { ...room.drawVotes },
    logs: [...room.logs],
    scores: room.scores ? { ...room.scores } : null,
    scoreNote: room.scoreNote,
  }
}
