import {
  advanceTurnFrom,
  applyMove,
  cloneGame,
  createGame,
  eliminateSeat,
} from '../src/game/engine.ts'
import { findMovePath, getLegalMoves } from '../src/game/moves.ts'
import { maskGameFor, maskLayoutFor } from '../src/game/mask.ts'
import { SEAT_NAMES, teamOf } from '../src/game/pieces.ts'
import { fromRelativeLayout, toRelativeLayout, validateLayout } from '../src/game/setup.ts'
import { computeScores } from '../src/game/levels.ts'
import type { GameState, Layout, Seat, Team, VisibilityMode } from '../src/game/types'
import { DRAW_SECONDS, RULES_VERSION, type RoomStatus, type SeatInfo, type Snapshot, type SwapRequest } from '../src/net/protocol.ts'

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
  duel: boolean
  swapRequest: SwapRequest | null
  strikes: Record<Seat, number>
  deadline: number | null
  drawRequester: Seat | null
  drawVotes: Record<Seat, boolean | null>
  // 求和确认独立计时：暂停回合计时并记录剩余时间，15 秒结束后恢复
  drawDeadline: number | null
  turnRemainingMs: number | null
  replaying: Record<Seat, boolean>
  // 联机结算后需所有在线玩家都点击「准备新局」才真正开始下一局
  restartVotes: Record<Seat, boolean>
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
const emptyReplaying = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })
const emptyRestartVotes = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })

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
    duel: false,
    swapRequest: null,
    strikes: emptyStrikes(),
    deadline: null,
    drawRequester: null,
    drawVotes: emptyVotes(),
    drawDeadline: null,
    turnRemainingMs: null,
    replaying: emptyReplaying(),
    restartVotes: emptyRestartVotes(),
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
  if (!connected) {
    room.replaying[seat] = false
    pushLog(room, `${slot.name} 掉线，座位将保留`)
    if (room.swapRequest && (room.swapRequest.from === seat || room.swapRequest.to === seat)) {
      room.swapRequest = null
    }
    maybeStartNextGame(room)
  }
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
    room.layouts[seat] = {}
    room.confirmed[seat] = false
    if (room.swapRequest && (room.swapRequest.from === seat || room.swapRequest.to === seat)) {
      room.swapRequest = null
    }
    pushLog(room, `${slot.name} 离开房间`)
    ensureHost(room)
    maybeBeginGame(room)
    return
  }
  slot.connected = false
  room.replaying[seat] = false
  pushLog(room, `${slot.name} 离开对局，座位保留`)
  ensureHost(room)
  if (room.status === 'end') maybeStartNextGame(room)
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

const occupiedSeats = (room: JunqiRoom): Seat[] =>
  SEATS.filter((seat) => room.seats[seat] !== null)

const isDuelPair = (seats: Seat[]): boolean =>
  seats.length === 2 && Math.abs(seats[0] - seats[1]) === 2

const beginGame = (room: JunqiRoom, duel: boolean) => {
  room.status = 'play'
  room.duel = duel
  room.swapRequest = null
  const active = occupiedSeats(room)
  let teams: Record<Seat, Team> | undefined
  if (duel) {
    // 对位双人：两家原本是队友，这里拆成敌对阵营，空位归首家阵营并直接出局
    const [first, second] = active
    teams = { 0: 0, 1: 0, 2: 0, 3: 0 }
    teams[first] = 0
    teams[second] = 1
  }
  room.game = createGame(room.layouts, teams)
  if (duel) {
    for (const seat of SEATS) {
      if (!room.seats[seat]) room.game.eliminated[seat] = true
    }
  }
  room.timeline = [cloneGame(room.game)]
  room.strikes = emptyStrikes()
  room.deadline = Date.now() + TURN_MS
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.drawDeadline = null
  room.turnRemainingMs = null
  room.replaying = emptyReplaying()
  room.restartVotes = emptyRestartVotes()
  room.scores = null
  room.scoreNote = null
  pushLog(
    room,
    duel
      ? `双人对战开始，由 ${nameOf(room, room.game.turn)} 先走`
      : `四家布阵完成，对局开始，由 ${nameOf(room, room.game.turn)} 先走`,
  )
}

// 四家全部提交，或仅剩对位两家且都完成调度时，自动开局
const maybeBeginGame = (room: JunqiRoom) => {
  if (room.status !== 'setup') return
  const active = occupiedSeats(room)
  if (active.length === 4 && active.every((seat) => room.confirmed[seat])) {
    beginGame(room, false)
    return
  }
  if (isDuelPair(active) && active.every((seat) => room.confirmed[seat])) {
    beginGame(room, true)
  }
}

const remapLayout = (layout: Layout | undefined, from: Seat, to: Seat): Layout => {
  if (!layout || Object.keys(layout).length === 0) return {}
  return fromRelativeLayout(to, toRelativeLayout(from, layout))
}

const swapSeats = (room: JunqiRoom, a: Seat, b: Seat) => {
  const slotA = room.seats[a]
  const slotB = room.seats[b]
  const layoutA = room.layouts[a]
  const layoutB = room.layouts[b]
  room.seats[a] = slotB
  room.seats[b] = slotA
  room.layouts[a] = remapLayout(layoutB, b, a)
  room.layouts[b] = remapLayout(layoutA, a, b)
  const confirmedA = room.confirmed[a]
  room.confirmed[a] = room.confirmed[b]
  room.confirmed[b] = confirmedA
}

const targetValid = (seat: number): seat is Seat => seat >= 0 && seat <= 3

export const requestSwap = (
  room: JunqiRoom,
  token: string,
  targetSeat: number,
): string | null => {
  if (room.status !== 'setup') return '只能在对局开始前换位'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (!targetValid(targetSeat) || targetSeat === seat) return '换位目标无效'
  if (room.swapRequest) return '已有换位请求等待回应'
  const target = room.seats[targetSeat]
  if (!target) {
    swapSeats(room, seat, targetSeat)
    pushLog(room, `${nameOf(room, targetSeat)} 移到${SEAT_NAMES[targetSeat]}空位`)
    maybeBeginGame(room)
    return null
  }
  if (!target.connected) return '对方当前不在线，无法换位'
  room.swapRequest = { from: seat, to: targetSeat }
  pushLog(
    room,
    `${nameOf(room, seat)} 请求与 ${nameOf(room, targetSeat)} 交换座位`,
  )
  return null
}

export const respondSwap = (room: JunqiRoom, token: string, accept: boolean): string | null => {
  const request = room.swapRequest
  if (!request) return '当前没有换位请求'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (seat !== request.to) return '这个换位请求不是发给你的'
  const fromName = nameOf(room, request.from)
  const toName = nameOf(room, request.to)
  room.swapRequest = null
  if (!accept) {
    pushLog(room, `${toName} 拒绝了与 ${fromName} 的换位请求`)
    return null
  }
  swapSeats(room, request.from, request.to)
  pushLog(room, `${fromName} 与 ${toName} 交换了座位`)
  maybeBeginGame(room)
  return null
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
  maybeBeginGame(room)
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
  room.drawDeadline = null
  room.turnRemainingMs = null
  room.replaying = emptyReplaying()
  room.restartVotes = emptyRestartVotes()
  const active = occupiedSeats(room)
  const { scores, note } = computeScores(game.winner, game.moveCount, game.teams, active)
  room.scores = scores
  room.scoreNote = note
  if (game.winner === 'draw') {
    pushLog(room, `本局和棋。${note}`)
    return
  }
  const winnerSeats = active.filter(
    (seat) => (game.teams?.[seat] ?? teamOf(seat)) === game.winner,
  )
  pushLog(room, `${winnerSeats.map((seat) => nameOf(room, seat)).join('、')} 一方获胜。${note}`)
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
  room.drawDeadline = null
  room.turnRemainingMs = null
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

const closeDraw = (room: JunqiRoom) => {
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.drawDeadline = null
  if (room.status === 'play' && room.game?.winner == null) {
    room.deadline = Date.now() + (room.turnRemainingMs ?? TURN_MS)
  }
  room.turnRemainingMs = null
}

export const requestRoomDraw = (room: JunqiRoom, token: string): string | null => {
  if (room.status !== 'play' || !room.game) return '对局尚未开始'
  if (room.game.winner !== null) return '对局已结束'
  if (room.drawRequester !== null) return '已有求和请求正在等待回应'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (room.game.eliminated[seat]) return '你已经出局'
  // 求和确认独立计时 15 秒；暂停回合计时并保留剩余时间，确认结束后再恢复
  room.turnRemainingMs = room.deadline === null ? TURN_MS : Math.max(1000, room.deadline - Date.now())
  room.deadline = null
  room.drawDeadline = Date.now() + DRAW_SECONDS * 1000
  room.drawRequester = seat
  room.drawVotes = emptyVotes()
  pushLog(room, `${nameOf(room, seat)} 请求求和，等待其他玩家 ${DRAW_SECONDS} 秒内确认`)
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
    room.drawDeadline = null
    room.turnRemainingMs = null
    finishRoom(room)
  } else {
    closeDraw(room)
    pushLog(room, '求和请求被拒绝')
  }
  return null
}

export const timeoutRoom = (room: JunqiRoom): boolean => {
  if (room.status !== 'play' || !room.game) return false
  if (room.drawRequester !== null) {
    if (room.drawDeadline === null || Date.now() < room.drawDeadline) return false
    closeDraw(room)
    pushLog(room, `求和请求 ${DRAW_SECONDS} 秒内未全部确认，已取消`)
    return true
  }
  if (room.deadline === null || Date.now() < room.deadline) return false
  passBySeat(room, room.game.turn, 'timeout')
  return true
}

export const restartRoom = (room: JunqiRoom, token: string): string | null => {
  if (room.status === 'setup') return '当前已经在布阵阶段'
  if (room.status !== 'end') return '对局进行中，结束后才能准备新局'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (room.restartVotes[seat]) return null
  room.restartVotes[seat] = true
  const connected = occupiedSeats(room).filter((item) => room.seats[item]?.connected)
  const ready = connected.filter((item) => room.restartVotes[item]).length
  pushLog(room, `${nameOf(room, seat)} 已准备新局（${ready}/${connected.length}）`)
  maybeStartNextGame(room, connected)
  return null
}

const maybeStartNextGame = (room: JunqiRoom, connected?: Seat[]) => {
  if (room.status !== 'end') return
  const active =
    connected ?? occupiedSeats(room).filter((seat) => room.seats[seat]?.connected)
  // 至少两名在线玩家准备后才开始，避免掉线只剩一人时意外重开
  if (active.length < 2) return
  if (!active.every((seat) => room.restartVotes[seat])) return
  startNextGame(room)
}

const startNextGame = (room: JunqiRoom) => {
  room.status = 'setup'
  room.layouts = emptyLayouts()
  room.confirmed = emptyConfirmed()
  room.game = null
  room.timeline = []
  room.duel = false
  room.swapRequest = null
  room.strikes = emptyStrikes()
  room.deadline = null
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.drawDeadline = null
  room.turnRemainingMs = null
  room.replaying = emptyReplaying()
  room.restartVotes = emptyRestartVotes()
  room.scores = null
  room.scoreNote = null
  pushLog(room, '所有在线玩家已准备，新的一局开始，请各家重新布阵')
}

export const setReplayStatus = (
  room: JunqiRoom,
  token: string,
  active: boolean,
): string | null => {
  if (room.status !== 'end') return '对局结束后才能查看复盘'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  room.replaying[seat] = active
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
      replaying: room.replaying[index as Seat],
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
    version: RULES_VERSION,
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
    duel: room.duel,
    swapRequest: room.swapRequest ? { ...room.swapRequest } : null,
    strikes: { ...room.strikes },
    deadline: room.deadline,
    drawRequester: room.drawRequester,
    drawVotes: { ...room.drawVotes },
    drawDeadline: room.drawDeadline,
    restartVotes: { ...room.restartVotes },
    logs: [...room.logs],
    scores: room.scores ? { ...room.scores } : null,
    scoreNote: room.scoreNote,
  }
}
