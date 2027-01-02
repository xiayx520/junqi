import {
  advanceTurnFrom,
  applyMove,
  cloneGame,
  createGame,
  eliminateSeat,
} from '../src/game/engine.ts'
import { findMovePath, getLegalMoves } from '../src/game/moves.ts'
import { maskGameFor, maskGameForPublic, maskLayoutFor, maskLayoutPieces } from '../src/game/mask.ts'
import { nodesById } from '../src/game/board.ts'
import { isRealPieceType, SEAT_NAMES, teamOf } from '../src/game/pieces.ts'
import { fromRelativeLayout, toRelativeLayout, validateLayout } from '../src/game/setup.ts'
import { computeScores } from '../src/game/levels.ts'
import { isGameState } from '../src/lib/autosave.ts'
import { isReplayEventKind, type ReplayEventKind } from '../src/game/replayAnalysis.ts'
import {
  MAX_COMMENT_LENGTH,
  MAX_EVENT_TEXT_LENGTH,
  MAX_PLAYER_NAME_LENGTH,
  truncateGrapheme,
} from '../src/lib/text.ts'
import type { GameState, Layout, Move, Seat, Team, VisibilityMode } from '../src/game/types'
import { DRAW_SECONDS, RULES_VERSION, type ChatMessage, type PlayerInfo, type ReplayEventRecord, type RoomStatus, type RoomSummary, type SeatInfo, type Snapshot, type SwapRequest } from '../src/net/protocol.ts'

export const TURN_MS = 30_000
// 当前行动玩家掉线后，回合计时延长到 60 秒
export const DISCONNECT_TURN_MS = 60_000
// 求和请求以未达成和棋方式关闭后，全房间进入 60 秒求和冷却
export const DRAW_COOLDOWN_MS = 60_000
// AI 代管使用最高强度 MCTS 的时间预算
export const TAKEOVER_AI_BUDGET_MS = 1600
const MAX_LOGS = 200
const MAX_CHAT = 100
const MAX_SPECTATORS = 8
// 复盘事件设置容量上限，避免反复重连 / 聊天把快照与持久化数据撑大
const MAX_REPLAY_EVENTS = 500

export type RoomAction =
  | { kind: 'move'; seat: Seat; from: string; to: string }
  | { kind: 'pass'; seat: Seat }
  | { kind: 'eliminate'; seat: Seat }
  | { kind: 'escape'; seat: Seat }
  | { kind: 'draw' }

// 复盘事件的结构化归属信息：seat 为稳定的行动者座位，系统事件为 null
export interface ReplayEventMeta {
  seat?: Seat | null
  kind?: ReplayEventKind
}

export interface SeatSlot {
  token: string
  name: string
  connected: boolean
  // 联机累计积分（服务端内存维护），用于高分玩家对低分对手的积分保护
  score: number
}

// 按座位令牌跨房间累计联机积分；持久化时由 exportRatings / importRatings 读写
const playerRatings = new Map<string, number>()

export const exportRatings = (): Record<string, number> => {
  const result: Record<string, number> = {}
  playerRatings.forEach((score, token) => {
    result[token] = score
  })
  return result
}

export const importRatings = (ratings: Record<string, number>) => {
  playerRatings.clear()
  Object.entries(ratings).forEach(([token, score]) => {
    if (!token || token === '__proto__' || token === 'constructor' || token === 'prototype') return
    if (typeof score !== 'number' || !Number.isFinite(score)) return
    playerRatings.set(token, Math.trunc(score))
  })
}

export interface SpectatorSlot {
  token: string
  name: string
  connected: boolean
  // 旁观槽位掉线时间，用于满员时优先回收最久离线的槽位
  disconnectedAt?: number
}

export interface JunqiRoom {
  id: string
  hostToken: string
  visibility: VisibilityMode
  status: RoomStatus
  seats: Array<SeatSlot | null>
  spectators: SpectatorSlot[]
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
  // 求和冷却截止时间戳，0 表示未处于冷却
  drawCooldownUntil: number
  turnRemainingMs: number | null
  replaying: Record<Seat, boolean>
  // 联机结算后需所有在线玩家都点击「准备新局」才真正开始下一局
  restartVotes: Record<Seat, boolean>
  // 掉线座位是否由 AI 代管
  takeover: Record<Seat, boolean>
  // 对局开始后若发生令牌轮换，由网关在广播前同步各连接
  pendingTokenRotation: boolean
  // 完整操作序列：结算前重放规则引擎，校验当前局面是否一致
  actionLog: RoomAction[]
  matchLayouts: Record<Seat, Layout> | null
  // 本局初始参战名单（开局时固化），逃跑 / 退出清空座位后仍用于复盘重建与结算表
  matchParticipants: PlayerInfo[]
  // 逃跑等特殊结束不在规则回放中判定胜负，只校验棋盘
  manualFinish: boolean
  settlementError: string | null
  chat: ChatMessage[]
  chatSeq: number
  logs: string[]
  // 完整复盘事件：与 timeline 步号对应，供所有客户端（含旁观者与后加入玩家）复盘战报使用
  replayEvents: ReplayEventRecord[]
  scores: Record<Seat, number> | null
  scoreNote: string | null
}

const SEATS: Seat[] = [0, 1, 2, 3]

const emptySeats = (): Array<SeatSlot | null> => [null, null, null, null]
const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })
const cloneLayouts = (layouts: Record<Seat, Layout>): Record<Seat, Layout> => ({
  0: { ...layouts[0] },
  1: { ...layouts[1] },
  2: { ...layouts[2] },
  3: { ...layouts[3] },
})
const emptyConfirmed = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })
const emptyStrikes = (): Record<Seat, number> => ({ 0: 0, 1: 0, 2: 0, 3: 0 })
const emptyVotes = (): Record<Seat, boolean | null> => ({ 0: null, 1: null, 2: null, 3: null })
const emptyReplaying = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })
const emptyRestartVotes = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })
const emptyTakeover = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })

const pushLog = (room: JunqiRoom, line: string) => {
  room.logs.push(line)
  if (room.logs.length > MAX_LOGS) room.logs = room.logs.slice(-MAX_LOGS)
}

const REPLAY_EVENT_PATTERN = /(超时|跳过|投降|逃跑|求和|和棋|判负|获胜|掉线|重连|代管|出局)/

const recordReplayEvent = (
  room: JunqiRoom,
  text: string,
  step: number,
  meta: ReplayEventMeta = {},
) => {
  if (step < 0 || !REPLAY_EVENT_PATTERN.test(text)) return
  const event: ReplayEventRecord = { step, text }
  if (meta.kind) event.kind = meta.kind
  if (meta.seat !== undefined) event.seat = meta.seat
  room.replayEvents.push(event)
  if (room.replayEvents.length > MAX_REPLAY_EVENTS) {
    room.replayEvents = room.replayEvents.slice(-MAX_REPLAY_EVENTS)
  }
}

// 对局中的系统日志同时归档为复盘事件；可传入即将进入的步号（走子 / 跳过等会追加新步骤）
const pushGameLog = (room: JunqiRoom, line: string, step?: number, meta?: ReplayEventMeta) => {
  pushLog(room, line)
  if (room.status !== 'play') return
  recordReplayEvent(room, line, step ?? Math.max(0, room.timeline.length - 1), meta)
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

const randomToken = (): string => {
  const cryptoObj = globalThis.crypto as Crypto | undefined
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID()
  return `tk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random()
    .toString(36)
    .slice(2)}`
}

// 轮换单个座位令牌：旧令牌立即失效，积分延续到新令牌
export const rotateSeatToken = (room: JunqiRoom, seat: Seat): string => {
  const slot = room.seats[seat]
  if (!slot) return ''
  const previous = slot.token
  const next = randomToken()
  slot.token = next
  if (room.hostToken === previous) room.hostToken = next
  playerRatings.set(next, playerRatings.get(previous) ?? slot.score)
  playerRatings.delete(previous)
  return next
}

// 对局开始时轮换玩家令牌，返回旧令牌 → 新令牌映射供网关同步连接
// 只轮换当前有活动连接的座位，避免掉线玩家因未收到新令牌而丢失座位
export const rotateRoomTokens = (
  room: JunqiRoom,
  activeTokens?: Set<string>,
): Map<string, string> => {
  const rotation = new Map<string, string>()
  for (const seat of SEATS) {
    const slot = room.seats[seat]
    if (!slot) continue
    if (activeTokens && !activeTokens.has(slot.token)) continue
    const previous = slot.token
    rotation.set(previous, rotateSeatToken(room, seat))
  }
  return rotation
}

// 回滚对局开始时的令牌轮换：落盘失败时恢复旧令牌与积分归属，避免下发未落盘的凭证
export const rollbackTokenRotation = (
  room: JunqiRoom,
  rotation: Map<string, string>,
) => {
  rotation.forEach((next, previous) => {
    const slot = room.seats.find((item) => item?.token === next)
    if (!slot) return
    slot.token = previous
    if (room.hostToken === next) room.hostToken = previous
    playerRatings.set(previous, playerRatings.get(next) ?? slot.score)
    playerRatings.delete(next)
  })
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
    spectators: [],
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
    drawCooldownUntil: 0,
    turnRemainingMs: null,
    replaying: emptyReplaying(),
    restartVotes: emptyRestartVotes(),
    takeover: emptyTakeover(),
    pendingTokenRotation: false,
    actionLog: [],
    matchLayouts: null,
    matchParticipants: [],
    manualFinish: false,
    settlementError: null,
    chat: [],
    chatSeq: 0,
    logs: [`房间 ${id} 已创建，进入房间即可布阵`],
    replayEvents: [],
    scores: null,
    scoreNote: null,
  }
  room.seats[0] = {
    token,
    name,
    connected: true,
    score: playerRatings.get(token) ?? 0,
  }
  return room
}

export type JoinResult = { ok: true; seat: Seat } | { ok: false; error: string }

export const joinRoom = (
  room: JunqiRoom,
  token: string,
  name: string,
  replaceSeat: Seat | null = null,
): JoinResult => {
  const existing = seatOfToken(room, token)
  if (existing !== null) {
    if (nameTaken(room, name, existing)) {
      return { ok: false, error: '昵称已被其他玩家使用，请换一个昵称' }
    }
    const slot = room.seats[existing] as SeatSlot
    slot.name = name
    slot.connected = true
    if (room.spectators.some((item) => item.token === token)) removeSpectator(room, token)
    return { ok: true, seat: existing }
  }
  // 对局进行中禁止中途加入；已结束的房间仍可坐上空位，准备下一局
  if (room.status === 'play') return { ok: false, error: '对局进行中，暂时无法加入' }
  if (nameTaken(room, name, replaceSeat)) {
    return { ok: false, error: '昵称已被其他玩家使用，请换一个昵称' }
  }
  // 同房同连接换新令牌重入时优先复用原座位，避免非满员房间跳到空位破坏对位 / 双人局
  const emptySeat = room.seats.findIndex((slot) => slot === null)
  const seat =
    replaceSeat !== null && room.seats[replaceSeat] !== null
      ? replaceSeat
      : emptySeat
  if (seat === null || seat < 0) return { ok: false, error: '房间已满' }
  // 同一令牌不能同时占用旁观槽位与玩家座位：入座时清理同令牌旁观槽位
  if (room.spectators.some((item) => item.token === token)) removeSpectator(room, token)
  if (replaceSeat !== null && seat === replaceSeat) {
    // 同一连接换新令牌重入满员房间：直接复用原座位并保留积分 / 房主 / 座位运行时状态
    const previousSlot = room.seats[seat] as SeatSlot
    const score = playerRatings.get(token) ?? previousSlot.score
    playerRatings.set(token, score)
    if (room.hostToken === previousSlot.token) room.hostToken = token
    room.seats[seat] = { token, name, connected: true, score }
    return { ok: true, seat }
  }
  room.seats[seat] = {
    token,
    name,
    connected: true,
    score: playerRatings.get(token) ?? 0,
  }
  pushLog(
    room,
    room.status === 'end' ? `${name} 加入房间，等待下一局` : `${name} 加入房间，开始布阵`,
  )
  return { ok: true, seat: seat as Seat }
}

const spectatorNameTaken = (
  room: JunqiRoom,
  name: string,
  exceptToken: string | null = null,
): boolean => {
  const normalized = name.trim().toLocaleLowerCase()
  return room.spectators.some(
    (slot) =>
      slot.token !== exceptToken && slot.name.trim().toLocaleLowerCase() === normalized,
  )
}

export type SpectateResult = { ok: true } | { ok: false; error: string }

// 旁观不占座位：房间已开局或坐满都可以进入，同样用令牌支持刷新重连
export const joinSpectator = (
  room: JunqiRoom,
  token: string,
  name: string,
  replaceToken: string | null = null,
): SpectateResult => {
  const existing = room.spectators.find((slot) => slot.token === token)
  if (existing) {
    if (nameTaken(room, name) || spectatorNameTaken(room, name, token)) {
      return { ok: false, error: '昵称已被其他玩家使用，请换一个昵称' }
    }
    existing.name = name
    existing.connected = true
    delete existing.disconnectedAt
    return { ok: true }
  }
  if (nameTaken(room, name) || spectatorNameTaken(room, name, replaceToken)) {
    return { ok: false, error: '昵称已被其他玩家使用，请换一个昵称' }
  }
  // 同令牌已占用玩家座位：允许该连接以旁观身份重连，但不新增旁观槽位，
  // 保持「同一令牌不同时占用旁观槽位与玩家座位」，也绝不修改座位信息
  if (seatOfToken(room, token) !== null) return { ok: true }
  // 同房同连接换新旁观令牌重入：直接复用原旁观槽位，满员在线旁观时不因先 join 后释放被拒
  if (replaceToken !== null) {
    const previous = room.spectators.find((slot) => slot.token === replaceToken)
    if (previous) {
      previous.token = token
      previous.name = name
      previous.connected = true
      delete previous.disconnectedAt
      return { ok: true }
    }
  }
  // 旁观名额只统计在线旁观者；槽位占满时回收最久离线槽位，保留同令牌刷新重连能力
  if (room.spectators.length >= MAX_SPECTATORS) {
    const stale = room.spectators
      .filter((slot) => !slot.connected)
      .sort((a, b) => (a.disconnectedAt ?? 0) - (b.disconnectedAt ?? 0))[0]
    if (stale) removeSpectator(room, stale.token)
    else return { ok: false, error: '旁观人数已满' }
  }
  room.spectators.push({ token, name, connected: true })
  pushLog(room, `${name} 进入旁观`)
  return { ok: true }
}

export const removeSpectator = (room: JunqiRoom, token: string) => {
  const slot = room.spectators.find((item) => item.token === token)
  if (!slot) return
  room.spectators = room.spectators.filter((item) => item.token !== token)
  pushLog(room, `${slot.name} 离开旁观`)
}

export const markSpectatorConnected = (
  room: JunqiRoom,
  token: string,
  connected: boolean,
) => {
  const slot = room.spectators.find((item) => item.token === token)
  if (!slot || slot.connected === connected) return
  slot.connected = connected
  if (!connected) {
    slot.disconnectedAt = Date.now()
    pushLog(room, `${slot.name} 旁观掉线`)
  } else {
    delete slot.disconnectedAt
  }
}

// 聊天序号严格保持在安全整数范围内；溢出时重排历史记录，保证后续 id 单调唯一
const nextChatId = (room: JunqiRoom): number => {
  let next = room.chatSeq + 1
  if (!Number.isSafeInteger(next) || next <= 0) {
    let renumbered = 0
    for (const message of room.chat) {
      renumbered += 1
      message.id = renumbered
    }
    room.chatSeq = renumbered
    next = renumbered + 1
  }
  room.chatSeq = next
  return next
}

export const sendChat = (
  room: JunqiRoom,
  token: string,
  raw: string,
  spectatorName?: string,
  trustedSpectator = false,
): string | null => {
  const text =
    typeof raw === 'string' ? truncateGrapheme(raw.trim(), MAX_COMMENT_LENGTH) : ''
  if (!text) return '聊天内容不能为空'
  if (spectatorName !== undefined) {
    // 旁观连接始终按旁观身份发言，即使同令牌刚被其他连接用于入座，
    // 或该令牌对应的座位已在开局时轮换为新令牌（trustedSpectator 仅由网关校验后传入）
    const spectator = room.spectators.find((slot) => slot.token === token)
    if (!spectator && !trustedSpectator && seatOfToken(room, token) === null) return '你不在房间中'
    const name =
      spectator?.name ??
      (truncateGrapheme(spectatorName.trim(), MAX_PLAYER_NAME_LENGTH) || '旁观')
    room.chat.push({
      id: nextChatId(room),
      seat: null,
      name,
      text,
      time: Date.now(),
    })
    if (room.chat.length > MAX_CHAT) room.chat = room.chat.slice(-MAX_CHAT)
    return null
  }
  const seat = seatOfToken(room, token)
  const spectator = seat === null ? room.spectators.find((slot) => slot.token === token) : undefined
  if (seat === null && !spectator) return '你不在房间中'
  room.chat.push({
    id: nextChatId(room),
    seat,
    name: seat !== null ? nameOf(room, seat) : (spectator as SpectatorSlot).name,
    text,
    time: Date.now(),
  })
  if (room.chat.length > MAX_CHAT) room.chat = room.chat.slice(-MAX_CHAT)
  return null
}

export const summarizeRoom = (room: JunqiRoom): RoomSummary => ({
  id: room.id,
  status: room.status,
  visibility: room.visibility,
  host: nameOf(room, hostSeatOf(room)),
  players: room.seats.filter((slot) => slot !== null).length,
  spectators: room.spectators.filter((slot) => slot.connected).length,
  duel: room.duel,
})

export const markConnected = (room: JunqiRoom, token: string, connected: boolean) => {
  const seat = seatOfToken(room, token)
  if (seat === null) return
  const slot = room.seats[seat] as SeatSlot
  if (slot.connected === connected) return
  slot.connected = connected
  if (!connected) {
    room.replaying[seat] = false
    pushGameLog(room, `${slot.name} 掉线，座位将保留`, undefined, { seat, kind: 'system' })
    // 当前行动玩家掉线：本回合计时延长到 60 秒，等待重连或队友开启 AI 代管
    if (room.status === 'play' && room.game?.turn === seat && room.game.winner === null) {
      room.deadline = Date.now() + DISCONNECT_TURN_MS
      pushGameLog(room, `${slot.name} 掉线，本回合行动时间延长至 60 秒`, undefined, {
        seat,
        kind: 'system',
      })
    }
    if (room.swapRequest && (room.swapRequest.from === seat || room.swapRequest.to === seat)) {
      room.swapRequest = null
    }
    maybeStartNextGame(room)
  } else {
    // 玩家重连：自动取消 AI 代管并交还操作权
    if (room.takeover[seat]) {
      room.takeover[seat] = false
      pushGameLog(room, `${slot.name} 已重连，AI 代管自动取消`, undefined, {
        seat,
        kind: 'system',
      })
    }
    if (room.status === 'play' && room.game?.turn === seat && room.game.winner === null) {
      room.deadline = Date.now() + TURN_MS
      pushGameLog(room, `${slot.name} 已重连，交还操作权`, undefined, { seat, kind: 'system' })
    }
  }
}

// 玩家重连：取消 AI 代管并把当前回合操作权交还。
// wasConnected 为 false 表示原本掉线后真正重连；在线连接反复重入不应续期回合或重复记事件。
export const markReconnected = (room: JunqiRoom, seat: Seat, wasConnected = false) => {
  const slot = room.seats[seat]
  if (!slot) return
  slot.connected = true
  if (!wasConnected) {
    if (room.takeover[seat]) {
      room.takeover[seat] = false
      pushGameLog(room, `${slot.name} 已重连，AI 代管自动取消`, undefined, {
        seat,
        kind: 'system',
      })
    }
    if (room.status === 'play' && room.game?.turn === seat && room.game.winner === null) {
      room.deadline = Date.now() + TURN_MS
      pushGameLog(room, `${slot.name} 已重连，交还操作权`, undefined, { seat, kind: 'system' })
    }
  }
  // 结算后掉线玩家重连可能补齐最后一名已准备的在线玩家，需要重新评估是否进入下一局
  maybeStartNextGame(room)
}

// 队友（双人局为对手）可为自己之外的掉线玩家开关 AI 代管
export const setTakeover = (
  room: JunqiRoom,
  token: string,
  targetSeat: Seat,
  enabled: boolean,
): string | null => {
  if (room.status !== 'play' || !room.game) return '对局开始后才能开启 AI 代管'
  if (room.game.winner !== null) return '对局已结束'
  const actor = seatOfToken(room, token)
  if (actor === null) return '你不在房间中'
  if (room.game.eliminated[actor]) return '你已经出局'
  const target = room.seats[targetSeat]
  if (!target) return '目标座位没有玩家'
  if (targetSeat === actor) return '不能为自己开启 AI 代管'
  if (room.game.eliminated[targetSeat]) return '该玩家已经出局'
  if (target.connected) return '该玩家在线，无需 AI 代管'
  const teams = room.game.teams
  const teamOfSeat = (seat: Seat): Team => teams?.[seat] ?? teamOf(seat)
  if (room.duel) {
    if (teamOfSeat(targetSeat) === teamOfSeat(actor)) return '双人局由对手决定是否开启 AI 代管'
  } else if (teamOfSeat(targetSeat) !== teamOfSeat(actor)) {
    return '只有队友可以决定是否开启 AI 代管'
  }
  if (room.takeover[targetSeat] === enabled) return null
  room.takeover[targetSeat] = enabled
  pushGameLog(
    room,
    `${nameOf(room, actor)} ${enabled ? '开启' : '关闭'}了 ${target.name} 的 AI 代管`,
    undefined,
    { seat: actor, kind: 'system' },
  )
  return null
}

// 当前是否轮到某个需要 AI 代管的掉线座位
export const takeoverSeatOf = (room: JunqiRoom): Seat | null => {
  if (room.status !== 'play' || !room.game || room.game.winner !== null) return null
  const seat = room.game.turn
  const slot = room.seats[seat]
  if (!slot || slot.connected || !room.takeover[seat]) return null
  return seat
}

// 房间身份、局面引用与操作序号共同决定 Worker 结果是否仍属于当前回合。
export const isTakeoverResultCurrent = (
  room: JunqiRoom,
  game: GameState,
  seat: Seat,
  gameVersion: number,
): boolean =>
  room.game === game &&
  room.actionLog.length === gameVersion &&
  takeoverSeatOf(room) === seat

// 将 Worker 返回的着法交给服务端权威规则再次校验，不信任计算结果本身。
export const applyTakeoverMove = (room: JunqiRoom, move: Move | null): boolean => {
  if (!move) return false
  const seat = takeoverSeatOf(room)
  if (seat === null) return false
  const slot = room.seats[seat]
  if (!slot) return false
  return roomMove(room, slot.token, move.from, move.to) === null
}

// 记录限流等安全事件，便于在房间战报中排查
export const recordSecurityEvent = (room: JunqiRoom, text: string) => {
  pushLog(room, `【安全】${text}`)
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

// 释放座位并清理该座位的布阵 / 投票 / 代管等运行时状态；联机积分保留到令牌上。
const clearSeat = (room: JunqiRoom, seat: Seat) => {
  const slot = room.seats[seat]
  if (!slot) return
  playerRatings.set(slot.token, slot.score)
  room.seats[seat] = null
  room.takeover[seat] = false
  room.layouts[seat] = {}
  room.confirmed[seat] = false
  room.strikes[seat] = 0
  room.replaying[seat] = false
  room.restartVotes[seat] = false
  if (room.swapRequest && (room.swapRequest.from === seat || room.swapRequest.to === seat)) {
    room.swapRequest = null
  }
}

export const leaveRoom = (room: JunqiRoom, token: string) => {
  const seat = seatOfToken(room, token)
  if (seat === null) return
  const slot = room.seats[seat] as SeatSlot
  const game = room.game
  const eliminated = game?.eliminated[seat] ?? false
  // 对局中仍在场的玩家主动退出视为逃跑：本局立即结束并按逃跑规则判定胜负；
  // 已经出局的玩家离开只释放座位，对局继续，不产生逃跑结算。
  if (room.status === 'play' && game && game.winner === null && !eliminated) {
    const teamOfSeat = (item: Seat): Team => game.teams?.[item] ?? teamOf(item)
    const escapedTeam = teamOfSeat(seat)
    const opponentTeam: Team = escapedTeam === 0 ? 1 : 0
    const others = occupiedSeats(room).filter((item) => item !== seat)
    const teammateAlive = others.some(
      (item) => teamOfSeat(item) === escapedTeam && !game.eliminated[item],
    )
    const opponentAlive = others.some(
      (item) => teamOfSeat(item) === opponentTeam && !game.eliminated[item],
    )
    // 双人局对方逃跑即判我方胜；四人局只有逃跑者队友已出局时判对方胜，否则双方不计分
    const winner: Team | 'draw' =
      room.duel || !teammateAlive ? (opponentAlive ? opponentTeam : 'draw') : 'draw'
    game.winner = winner
    room.timeline.push(cloneGame(game))
    room.actionLog.push({ kind: 'escape', seat })
    room.manualFinish = true
    pushGameLog(room, `${slot.name} 逃跑，本局结束`, undefined, { seat, kind: 'escape' })
    finishRoom(room, {
      settlementNote: winner === 'draw' ? '有人逃跑，双方不计分' : undefined,
    })
  }
  // 对局已结束或布阵阶段：释放座位
  clearSeat(room, seat)
  pushLog(room, `${slot.name} 离开房间`)
  ensureHost(room)
  if (room.status === 'setup') maybeBeginGame(room)
  else maybeStartNextGame(room)
}

// 改名：进入房间后仍可调整昵称，避免多人都显示默认昵称
export const renameSeat = (room: JunqiRoom, token: string, name: string): string | null => {
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  const slot = room.seats[seat] as SeatSlot
  const next = truncateGrapheme(name.trim(), MAX_PLAYER_NAME_LENGTH)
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

const participantSeatsRecord = (seats: readonly Seat[]): Record<Seat, boolean> => ({
  0: seats.includes(0),
  1: seats.includes(1),
  2: seats.includes(2),
  3: seats.includes(3),
})

const isDuelPair = (seats: Seat[]): boolean =>
  seats.length === 2 && Math.abs(seats[0] - seats[1]) === 2

// 双人局空位 / 已出局座位不能作为首回合：把回合修正到首个存活座位，
// 开局与操作序列重放共用同一套规则，保证初始状态逐字段一致。
const syncInitialTurn = (game: GameState) => {
  if (game.eliminated[game.turn]) {
    const firstAlive = SEATS.find((seat) => !game.eliminated[seat])
    if (firstAlive !== undefined) game.turn = firstAlive
  }
}

const beginGame = (room: JunqiRoom, duel: boolean) => {
  room.status = 'play'
  room.duel = duel
  room.swapRequest = null
  const active = occupiedSeats(room)
  room.matchParticipants = active.map((seat) => ({
    seat,
    name: room.seats[seat]?.name ?? `${SEAT_NAMES[seat]}玩家`,
  }))
  let teams: Record<Seat, Team> | undefined
  if (duel) {
    // 对位双人：两家原本是队友，这里拆成敌对阵营，空位归首家阵营并直接出局
    const [first, second] = active
    teams = { 0: 0, 1: 0, 2: 0, 3: 0 }
    teams[first] = 0
    teams[second] = 1
  }
  room.game = createGame(room.layouts, teams)
  room.game.participants = participantSeatsRecord(active)
  if (duel) {
    for (const seat of SEATS) {
      if (!room.seats[seat]) room.game.eliminated[seat] = true
    }
  }
  // 双人局可能坐在 1/3 号位：跳过空位 / 已出局座位，避免首回合轮到无人可操作的座位
  syncInitialTurn(room.game)
  room.timeline = [cloneGame(room.game)]
  room.strikes = emptyStrikes()
  const firstConnected = room.seats[room.game.turn]?.connected ?? true
  room.deadline = Date.now() + (firstConnected ? TURN_MS : DISCONNECT_TURN_MS)
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.drawDeadline = null
  room.drawCooldownUntil = 0
  room.turnRemainingMs = null
  room.replaying = emptyReplaying()
  room.restartVotes = emptyRestartVotes()
  room.takeover = emptyTakeover()
  // 对局开始轮换所有玩家令牌，旧令牌立即失效
  room.pendingTokenRotation = true
  room.actionLog = []
  room.matchLayouts = cloneLayouts(room.layouts)
  room.manualFinish = false
  room.settlementError = null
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
  // 结束阶段的换位也必须让「准备新局」与「复盘查看」跟随玩家，而不是留在旧座位
  const restartA = room.restartVotes[a]
  room.restartVotes[a] = room.restartVotes[b]
  room.restartVotes[b] = restartA
  const replayingA = room.replaying[a]
  room.replaying[a] = room.replaying[b]
  room.replaying[b] = replayingA
}

const targetValid = (seat: number): seat is Seat => seat >= 0 && seat <= 3

// 下一局尚未开始（setup / end）时允许换位；对局进行中禁止换位
const canSwap = (room: JunqiRoom): boolean => room.status === 'setup' || room.status === 'end'

export const requestSwap = (
  room: JunqiRoom,
  token: string,
  targetSeat: number,
): string | null => {
  if (!canSwap(room)) return '只能在对局开始前换位'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (!targetValid(targetSeat) || targetSeat === seat) return '换位目标无效'
  if (room.swapRequest) return '已有换位请求等待回应'
  const target = room.seats[targetSeat]
  if (!target) {
    swapSeats(room, seat, targetSeat)
    pushLog(room, `${nameOf(room, targetSeat)} 移到${SEAT_NAMES[targetSeat]}空位`)
    if (room.status === 'end') maybeStartNextGame(room)
    else maybeBeginGame(room)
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
  if (room.status === 'end') maybeStartNextGame(room)
  else maybeBeginGame(room)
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
  // 取消调度后从其他人棋盘上撤下已提交的阵型占位
  room.layouts[seat] = {}
  pushLog(room, `${nameOf(room, seat)} 取消调度`)
  return null
}

type RoomReplay = { replay: GameState; timeline: GameState[] }

const replayRoomActions = (room: JunqiRoom): RoomReplay | { error: string } => {
  const game = room.game
  if (!game) return { error: '对局不存在' }
  if (!room.matchLayouts) return { error: '缺少初始布阵，无法回放' }
  let replay = createGame(room.matchLayouts, game.teams)
  // 逃跑玩家结算后座位会被释放，必须按开局参战名单判断空位，避免把其合法回合提前标记出局
  const initialSeats =
    room.matchParticipants.length > 0
      ? room.matchParticipants.map((item) => item.seat)
      : SEATS.filter((seat) => Object.keys(room.matchLayouts?.[seat] ?? {}).length > 0)
  replay.participants = participantSeatsRecord(initialSeats)
  if (room.duel) {
    for (const seat of SEATS) {
      if (!initialSeats.includes(seat)) replay.eliminated[seat] = true
    }
  }
  // 与 beginGame 保持一致：双人局空位回合修正到首个存活座位
  syncInitialTurn(replay)
  // 时间线首帧为开局初始局面，与实时开局的 [cloneGame(initial), ...] 严格对齐
  const timeline: GameState[] = [cloneGame(replay)]
  try {
    for (const action of room.actionLog) {
      if (replay.winner !== null) return { error: '终局后仍存在操作记录' }
      if (action.kind === 'move') {
        if (replay.turn !== action.seat) return { error: '走子行动方与回合不一致' }
        const piece = replay.board[action.from]
        if (!piece || piece.owner !== action.seat) return { error: '走子棋子与行动方不一致' }
        if (!getLegalMoves(replay, action.from).some((move) => move.to === action.to)) {
          return { error: '操作序列包含非法着法' }
        }
        const path = findMovePath(replay, action.from, action.to)
        replay = applyMove(replay, { from: action.from, to: action.to, path }).state
      } else if (action.kind === 'pass') {
        if (replay.turn !== action.seat || replay.eliminated[action.seat]) {
          return { error: '跳过记录与行动方不一致' }
        }
        replay = advanceTurnFrom(replay, action.seat)
      } else if (action.kind === 'eliminate') {
        if (replay.turn !== action.seat || replay.eliminated[action.seat]) {
          return { error: '出局记录与行动方不一致' }
        }
        replay = eliminateSeat(replay, action.seat)
      } else if (action.kind === 'draw') {
        // 求和投票通过：和棋由终局直接写入操作序列，供回放与重启恢复校验
        replay = { ...replay, winner: 'draw' }
      } else {
        // escape 为人工结束，不参与规则推演，但仍不允许在正式终局后追加。
        continue
      }
      timeline.push(cloneGame(replay))
    }
  } catch {
    return { error: '操作序列无法重放' }
  }
  return { replay, timeline }
}

const compareReplayState = (replay: GameState, game: GameState, manualFinish: boolean): string | null => {
  if (replay.moveCount !== game.moveCount) return '走子步数不一致'
  if (replay.noCaptureMoves !== game.noCaptureMoves) return '无吃子步数不一致'
  if (replay.turn !== game.turn) return '当前回合不一致'
  if (replay.lastMove?.from !== game.lastMove?.from || replay.lastMove?.to !== game.lastMove?.to) {
    return '最后走子记录不一致'
  }
  if (JSON.stringify(replay.record) !== JSON.stringify(game.record)) return '最后战报不一致'
  for (const seat of SEATS) {
    if (replay.eliminated[seat] !== game.eliminated[seat]) return '出局状态不一致'
    if (replay.revealedFlags[seat] !== game.revealedFlags[seat]) return '军旗公开状态不一致'
    if ((replay.teams?.[seat] ?? null) !== (game.teams?.[seat] ?? null)) return '阵营状态不一致'
  }
  for (const nodeId of Object.keys({ ...replay.board, ...game.board })) {
    const a = replay.board[nodeId]
    const b = game.board[nodeId]
    if (Boolean(a) !== Boolean(b)) return '棋盘棋子数量不一致'
    if (!a || !b) continue
    if (a.id !== b.id || a.owner !== b.owner || a.type !== b.type) return '棋盘棋子状态不一致'
  }
  // 逃跑等人工结束的胜负无法由规则推导，其余字段仍必须逐项一致。
  if (!manualFinish && replay.winner !== game.winner) return '胜负判定不一致'
  return null
}

export const verifyRoomReplay = (room: JunqiRoom): string | null => {
  const game = room.game
  if (!game) return null
  const result = replayRoomActions(room)
  if ('error' in result) return result.error
  return compareReplayState(result.replay, game, room.manualFinish)
}

// 从初始布阵与操作序列重建复盘时间线，避免把整张大时间线写入数据库
export const rebuildTimeline = (room: JunqiRoom): string | null => {
  const game = room.game
  if (!game) {
    room.timeline = []
    return null
  }
  const result = replayRoomActions(room)
  if ('error' in result) {
    room.timeline = [cloneGame(game)]
    return result.error
  }
  const stateError = compareReplayState(result.replay, game, room.manualFinish)
  if (stateError) {
    room.timeline = [cloneGame(game)]
    return stateError
  }
  const timeline = result.timeline
  const last = timeline[timeline.length - 1]
  // 和棋、逃跑等人工终局补上最终局面
  if (!last || last.winner !== game.winner) timeline.push(cloneGame(game))
  room.timeline = timeline
  return null
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const sanitizeRestoredLayout = (seat: Seat, value: unknown): Layout => {
  if (!isPlainRecord(value)) return {}
  const layout: Layout = {}
  for (const [nodeId, type] of Object.entries(value)) {
    const node = nodesById[nodeId]
    if (!node || node.seat !== seat) continue
    if (!isRealPieceType(type)) continue
    layout[nodeId] = type
  }
  return layout
}

const sanitizeRestoredChat = (raw: unknown): ChatMessage[] => {
  if (!Array.isArray(raw)) return []
  const messages: ChatMessage[] = []
  for (const item of raw) {
    if (!isPlainRecord(item)) continue
    if (
      typeof item.id !== 'number' ||
      !Number.isSafeInteger(item.id) ||
      item.id < 0 ||
      item.seat === undefined ||
      (item.seat !== null && !SEATS.includes(item.seat as Seat)) ||
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      typeof item.text !== 'string' ||
      !item.text.trim() ||
      typeof item.time !== 'number' ||
      !Number.isFinite(item.time)
    ) {
      continue
    }
    messages.push({
      id: item.id,
      seat: item.seat as Seat | null,
      name: truncateGrapheme(item.name.trim(), MAX_PLAYER_NAME_LENGTH),
      text: truncateGrapheme(item.text.trim(), MAX_COMMENT_LENGTH),
      time: Math.max(0, Math.trunc(item.time)),
    })
  }
  return messages.slice(-MAX_CHAT)
}

const sanitizeRestoredLogs = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((line): line is string => typeof line === 'string')
    .map((line) => truncateGrapheme(line.trim(), MAX_EVENT_TEXT_LENGTH))
    .filter((line) => line.length > 0)
    .slice(-MAX_LOGS)
}

const sanitizeRestoredParticipants = (raw: unknown): PlayerInfo[] => {
  if (!Array.isArray(raw)) return []
  const seen = new Set<Seat>()
  const participants: PlayerInfo[] = []
  for (const item of raw) {
    if (!isPlainRecord(item) || !SEATS.includes(item.seat as Seat)) continue
    const seat = item.seat as Seat
    if (seen.has(seat)) continue
    if (typeof item.name !== 'string') continue
    const name = truncateGrapheme(item.name.trim(), MAX_PLAYER_NAME_LENGTH)
    if (!name) continue
    seen.add(seat)
    participants.push({ seat, name })
  }
  return participants
}

const sanitizeRestoredScores = (raw: unknown): Record<Seat, number> | null => {
  if (!isPlainRecord(raw)) return null
  const scores: Record<Seat, number> = { 0: 0, 1: 0, 2: 0, 3: 0 }
  let hasValidScore = false
  for (const seat of SEATS) {
    const value = raw[seat]
    if (typeof value === 'number' && Number.isFinite(value)) {
      scores[seat] = Math.trunc(value)
      hasValidScore = true
    }
  }
  return hasValidScore ? scores : null
}

const sanitizeRestoredReplayEvents = (
  raw: unknown,
  maxStep: number,
): ReplayEventRecord[] => {
  if (!Array.isArray(raw)) return []
  const events: ReplayEventRecord[] = []
  for (const item of raw) {
    if (!isPlainRecord(item) || typeof item.text !== 'string') continue
    const text = truncateGrapheme(item.text.trim(), MAX_EVENT_TEXT_LENGTH)
    if (!text) continue
    const rawStep =
      typeof item.step === 'number' && Number.isFinite(item.step) ? Math.round(item.step) : 0
    const event: ReplayEventRecord = {
      step: Math.max(0, Math.min(Math.max(0, maxStep), rawStep)),
      text,
    }
    // 保留服务端下发的结构化归属；旧数据无字段时保持缺省，由客户端回退文本推断
    if (isReplayEventKind(item.kind)) event.kind = item.kind
    if (item.seat === null) event.seat = null
    else if (
      typeof item.seat === 'number' &&
      Number.isInteger(item.seat) &&
      item.seat >= 0 &&
      item.seat <= 3
    ) {
      event.seat = item.seat as Seat
    }
    events.push(event)
  }
  return events.slice(-MAX_REPLAY_EVENTS)
}

const normalizeSeatRecord = <T>(
  raw: unknown,
  sanitize: (value: unknown, seat: Seat) => T,
): Record<Seat, T> => {
  const source = isPlainRecord(raw) ? raw : {}
  return {
    0: sanitize(source[0], 0),
    1: sanitize(source[1], 1),
    2: sanitize(source[2], 2),
    3: sanitize(source[3], 3),
  }
}

// 服务重启后恢复房间：所有连接都已断开，等待玩家重新加入。
// 结构残缺或重放抛错的房间返回 false，由上层逐房间跳过，单条坏记录不拖垮服务启动。
export const normalizeRestoredRoom = (room: JunqiRoom): boolean => {
  try {
    if (!isPlainRecord(room) || typeof room.id !== 'string' || !Array.isArray(room.seats)) {
      return false
    }
    if (room.seats.length !== 4) return false
    if (room.status !== 'setup' && room.status !== 'play' && room.status !== 'end') return false

    let occupied = 0
    for (const seat of SEATS) {
      const slot = room.seats[seat]
      if (!slot) continue
      if (
        !isPlainRecord(slot) ||
        typeof slot.token !== 'string' ||
        typeof slot.name !== 'string'
      ) {
        return false
      }
      slot.connected = false
      const rating = playerRatings.get(slot.token)
      slot.score = rating ?? (Number.isFinite(slot.score) ? slot.score : 0)
      occupied += 1
    }
    if (occupied === 0) return false
    if (!isPlainRecord(room.layouts)) return false
    if (room.matchLayouts !== null && !isPlainRecord(room.matchLayouts)) return false
    if (room.status === 'setup') {
      room.game = null
    } else if (!isGameState(room.game)) {
      return false
    }
    room.layouts = normalizeSeatRecord(room.layouts, (value, seat) =>
      sanitizeRestoredLayout(seat, value),
    )
    if (room.matchLayouts) {
      room.matchLayouts = normalizeSeatRecord(room.matchLayouts, (value, seat) =>
        sanitizeRestoredLayout(seat, value),
      )
    }
    if (!room.hostToken || seatOfToken(room, room.hostToken) === null) {
      const first = room.seats.find((slot) => slot !== null)
      room.hostToken = first?.token ?? ''
    }

    room.spectators = []
    room.confirmed = normalizeSeatRecord(room.confirmed, (value) => value === true)
    room.strikes = normalizeSeatRecord(room.strikes, (value) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0,
    )
    room.duel = room.duel === true
    if (
      room.visibility !== 'open' &&
      room.visibility !== 'partner' &&
      room.visibility !== 'dark'
    ) {
      room.visibility = 'dark'
    }
    room.manualFinish = room.manualFinish === true
    room.settlementError = typeof room.settlementError === 'string' ? room.settlementError : null
    room.scores = sanitizeRestoredScores(room.scores)
    room.scoreNote = typeof room.scoreNote === 'string' ? room.scoreNote : null
    room.pendingTokenRotation = false
    room.deadline = null
    room.drawRequester = null
    room.drawVotes = emptyVotes()
    room.drawDeadline = null
    room.drawCooldownUntil =
      typeof room.drawCooldownUntil === 'number' && Number.isFinite(room.drawCooldownUntil)
        ? room.drawCooldownUntil
        : 0
    room.turnRemainingMs = null
    room.replaying = emptyReplaying()
    room.restartVotes = emptyRestartVotes()
    const restoredTakeover = emptyTakeover()
    if (
      room.status === 'play' &&
      room.game &&
      room.game.winner === null &&
      isPlainRecord(room.takeover)
    ) {
      for (const seat of SEATS) {
        if (
          room.seats[seat] &&
          !room.game.eliminated[seat] &&
          room.takeover[seat] === true
        ) {
          restoredTakeover[seat] = true
        }
      }
    }
    room.takeover = restoredTakeover
    room.swapRequest = null
    if (!Array.isArray(room.actionLog)) room.actionLog = []
    room.chat = sanitizeRestoredChat(room.chat)
    const maxChatId = room.chat.reduce((max, item) => Math.max(max, item.id), 0)
    room.chatSeq =
      typeof room.chatSeq === 'number' &&
      Number.isSafeInteger(room.chatSeq) &&
      room.chatSeq >= 0
        ? Math.max(room.chatSeq, maxChatId)
        : maxChatId
    room.matchParticipants = sanitizeRestoredParticipants(room.matchParticipants)
    // 兼容旧快照：缺少开局名单时按保留的初始布阵 / 当前座位回填，避免结算表与回放失真
    if (room.matchParticipants.length === 0 && room.matchLayouts) {
      const layoutSeats = SEATS.filter(
        (seat) => Object.keys(room.matchLayouts?.[seat] ?? {}).length > 0,
      )
      const fallbackSeats = layoutSeats.length > 0 ? layoutSeats : occupiedSeats(room)
      room.matchParticipants = fallbackSeats.map((seat) => ({
        seat,
        name: room.seats[seat]?.name ?? `${SEAT_NAMES[seat]}玩家`,
      }))
    }
    // 旧快照局面缺少显式参赛座位表时，用开局名单补全，避免双人空位与真实出局座位混淆
    if (room.game && !room.game.participants && room.matchParticipants.length > 0) {
      room.game.participants = participantSeatsRecord(
        room.matchParticipants.map((item) => item.seat),
      )
    }
    room.logs = sanitizeRestoredLogs(room.logs)
    if (!Array.isArray(room.timeline)) room.timeline = []
    if (!Array.isArray(room.replayEvents)) room.replayEvents = []

    const replayError = rebuildTimeline(room)
    // 时间线重建失败说明存档局面 / 操作序列已损坏，拒绝整条记录而不是保留坏局面
    if (replayError) return false
    room.replayEvents = sanitizeRestoredReplayEvents(
      room.replayEvents,
      Math.max(0, room.timeline.length - 1),
    )
    pushLog(room, '服务已重启，房间已恢复，请重新连接')
    return true
  } catch {
    return false
  }
}

// 恢复后的第一个玩家进入房间时再启动回合计时，避免停服期间被判超时
export const resumeRoomAfterRestore = (room: JunqiRoom) => {
  if (room.status !== 'play' || !room.game || room.game.winner !== null) return
  if (room.deadline !== null || room.drawRequester !== null) return
  room.deadline = Date.now() + DISCONNECT_TURN_MS
  pushLog(room, '服务重启后玩家已重新进入，本回合等待行动玩家重连（60 秒）')
}

const finishRoom = (room: JunqiRoom, options: { settlementNote?: string } = {}) => {
  const game = room.game
  if (!game || game.winner === null) return
  room.status = 'end'
  room.deadline = null
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.drawDeadline = null
  room.drawCooldownUntil = 0
  room.turnRemainingMs = null
  room.replaying = emptyReplaying()
  room.restartVotes = emptyRestartVotes()
  room.takeover = emptyTakeover()
  // 结算前用服务端操作序列重放规则引擎，校验当前局面
  const replayError = verifyRoomReplay(room)
  room.settlementError = replayError
  if (replayError) {
    room.scores = { 0: 0, 1: 0, 2: 0, 3: 0 }
    room.scoreNote = '服务端回放校验失败，本局不计分'
    pushLog(room, `【安全】回放校验失败：${replayError}，本局不计分`)
    return
  }
  const active = occupiedSeats(room)
  const teamOfSeat = (seat: Seat) => game.teams?.[seat] ?? teamOf(seat)
  const opponentSeats =
    game.winner === 'draw'
      ? []
      : active.filter((seat) => teamOfSeat(seat) !== game.winner)
  // 高分保护：自己超过 50 分且对手中有人低于 50 分时不增加积分
  const protect = (seat: Seat) => {
    const mine = room.seats[seat]?.score ?? 0
    if (mine <= 50) return false
    return opponentSeats.some((opponent) => (room.seats[opponent]?.score ?? 0) < 50)
  }
  const { scores, note } = computeScores(
    game.winner,
    game.moveCount,
    game.teams,
    active,
    protect,
  )
  room.scores = scores
  room.scoreNote = options.settlementNote ?? note
  // 把本局积分累计回各自座位与令牌，供后续对局的高分保护判定
  for (const seat of active) {
    const slot = room.seats[seat]
    if (!slot) continue
    slot.score += scores[seat] ?? 0
    playerRatings.set(slot.token, slot.score)
  }
  const finalStep = Math.max(0, room.timeline.length - 1)
  if (game.winner === 'draw') {
    // note 已含「和棋」措辞，日志不再重复拼接；逃跑导致的和棋由调用方传入结算说明。
    const line = options.settlementNote ?? `本局和棋，${note.replace(/^和棋[，,]\s*/, '')}`
    pushLog(room, line)
    recordReplayEvent(room, line, finalStep, { seat: null, kind: 'draw' })
    return
  }
  const winnerSeats = active.filter((seat) => teamOfSeat(seat) === game.winner)
  const line = `${winnerSeats.map((seat) => nameOf(room, seat)).join('、')} 一方获胜。${note}`
  pushLog(room, line)
  recordReplayEvent(room, line, finalStep, { seat: null, kind: 'system' })
}

const advanceRoom = (room: JunqiRoom) => {
  room.timeline.push(cloneGame(room.game as GameState))
  if ((room.game as GameState).winner !== null) {
    finishRoom(room)
    return
  }
  const nextSeat = room.game?.turn
  const connected = nextSeat === undefined ? true : (room.seats[nextSeat]?.connected ?? true)
  room.deadline = Date.now() + (connected ? TURN_MS : DISCONNECT_TURN_MS)
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.drawDeadline = null
  room.turnRemainingMs = null
}

const eliminatedMessage = (
  room: JunqiRoom,
  before: Record<Seat, boolean>,
  except: Seat,
  step?: number,
) => {
  if (!room.game) return
  for (const seat of SEATS) {
    if (seat !== except && room.game.eliminated[seat] && !before[seat]) {
      pushGameLog(room, `${nameOf(room, seat)} 出局`, step, { seat, kind: 'eliminate' })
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
  if (room.drawRequester !== null) return '求和请求进行中，暂不能走子'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  if (room.game.turn !== seat) return '还没轮到你行动'
  const piece = room.game.board[from]
  if (!piece || piece.owner !== seat) return '只能移动自己的棋子'
  if (!getLegalMoves(room.game, from).some((move) => move.to === to)) {
    return '该走法不符合规则'
  }
  const path = findMovePath(room.game, from, to)
  const before = { ...room.game.eliminated }
  const nextStep = room.timeline.length
  const result = applyMove(room.game, { from, to, path })
  room.game = result.state
  room.actionLog.push({ kind: 'move', seat, from, to })
  eliminatedMessage(room, before, seat, nextStep)
  advanceRoom(room)
  return null
}

const passBySeat = (room: JunqiRoom, seat: Seat, reason: 'skip' | 'timeout'): string | null => {
  if (room.status !== 'play' || !room.game) return '对局尚未开始'
  if (room.drawRequester !== null) return '求和请求进行中，暂不能跳过'
  if (room.game.turn !== seat) return '还没轮到你行动'
  const count = (room.strikes[seat] ?? 0) + 1
  room.strikes[seat] = count
  const before = { ...room.game.eliminated }
  const name = nameOf(room, seat)
  const label = reason === 'timeout' ? '超时' : '跳过'
  // 跳过 / 超时会在 advanceRoom 中追加新的时间线步骤
  const nextStep = room.timeline.length

  const eventKind: ReplayEventKind = reason === 'timeout' ? 'timeout' : 'skip'
  if (count >= 5) {
    room.game = eliminateSeat(room.game, seat)
    room.actionLog.push({ kind: 'eliminate', seat })
    pushGameLog(room, `${name} ${label}累计达到 5 次，判负`, nextStep, {
      seat,
      kind: eventKind,
    })
  } else {
    room.game = advanceTurnFrom(room.game, seat)
    room.actionLog.push({ kind: 'pass', seat })
    pushGameLog(
      room,
      `${name} ${reason === 'timeout' ? '超时未行动' : '选择跳过'}（${count}/5）`,
      nextStep,
      { seat, kind: eventKind },
    )
  }
  eliminatedMessage(room, before, seat, nextStep)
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
  if (room.drawRequester !== null) return '求和请求进行中，暂不能投降'
  const seat = seatOfToken(room, token)
  if (seat === null) return '你不在房间中'
  // 20 步之内不允许投降
  if (room.game.moveCount < 20) return '20 步之内不允许投降'
  if (room.game.turn !== seat) return '只能在自己回合投降'
  if (room.game.eliminated[seat]) return '你已经出局'
  const before = { ...room.game.eliminated }
  const nextStep = room.timeline.length
  room.game = eliminateSeat(room.game, seat)
  room.actionLog.push({ kind: 'eliminate', seat })
  pushGameLog(room, `${nameOf(room, seat)} 投降，退出本局`, nextStep, {
    seat,
    kind: 'surrender',
  })
  eliminatedMessage(room, before, seat, nextStep)
  advanceRoom(room)
  return null
}

const closeDraw = (room: JunqiRoom) => {
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.drawDeadline = null
  // 未达成和棋的关闭（被拒绝或超时取消）进入全房间求和冷却
  room.drawCooldownUntil = Date.now() + DRAW_COOLDOWN_MS
  if (room.status === 'play' && room.game?.winner == null) {
    const nextSeat = room.game?.turn
    const connected = nextSeat === undefined ? true : (room.seats[nextSeat]?.connected ?? true)
    const fallback = connected ? TURN_MS : DISCONNECT_TURN_MS
    room.deadline = Date.now() + (room.turnRemainingMs ?? fallback)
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
  if (room.drawCooldownUntil > Date.now()) {
    const seconds = Math.max(1, Math.ceil((room.drawCooldownUntil - Date.now()) / 1000))
    return `求和冷却中，还需等待约 ${seconds} 秒`
  }
  // 求和确认独立计时 15 秒；暂停回合计时并保留剩余时间，确认结束后再恢复
  room.turnRemainingMs = room.deadline === null ? TURN_MS : Math.max(1000, room.deadline - Date.now())
  room.deadline = null
  room.drawDeadline = Date.now() + DRAW_SECONDS * 1000
  room.drawRequester = seat
  room.drawVotes = emptyVotes()
  pushGameLog(
    room,
    `${nameOf(room, seat)} 请求求和，等待其他玩家 ${DRAW_SECONDS} 秒内确认`,
    undefined,
    { seat, kind: 'draw' },
  )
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

  // 任意一家拒绝即关闭求和：恢复原回合剩余计时，不再等待其余玩家投票或超时
  if (!agree) {
    closeDraw(room)
    pushGameLog(room, '求和请求被拒绝', undefined, { seat: null, kind: 'draw' })
    return null
  }

  const voters = SEATS.filter(
    (item) => item !== room.drawRequester && !room.game?.eliminated[item],
  )
  if (voters.some((item) => room.drawVotes[item] === null)) return null

  if (voters.every((item) => room.drawVotes[item] === true)) {
    room.actionLog.push({ kind: 'draw' })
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
    pushGameLog(room, '求和请求被拒绝', undefined, { seat: null, kind: 'draw' })
  }
  return null
}

export const timeoutRoom = (room: JunqiRoom): boolean => {
  if (room.status !== 'play' || !room.game) return false
  if (room.drawRequester !== null) {
    if (room.drawDeadline === null || Date.now() < room.drawDeadline) return false
    closeDraw(room)
    pushGameLog(room, `求和请求 ${DRAW_SECONDS} 秒内未全部确认，已取消`, undefined, {
      seat: null,
      kind: 'draw',
    })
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
  // 幂等：已准备玩家重复请求时仍重新评估，避免掉线重连后缺少开局触发点
  if (!room.restartVotes[seat]) {
    room.restartVotes[seat] = true
    const connected = occupiedSeats(room).filter((item) => room.seats[item]?.connected)
    const ready = connected.filter((item) => room.restartVotes[item]).length
    pushLog(room, `${nameOf(room, seat)} 已准备新局（${ready}/${connected.length}）`)
  }
  maybeStartNextGame(room)
  return null
}

const maybeStartNextGame = (room: JunqiRoom, connected?: Seat[]) => {
  if (room.status !== 'end') return
  const active =
    connected ?? occupiedSeats(room).filter((seat) => room.seats[seat]?.connected)
  // 至少两名在线玩家准备后才开始，避免掉线只剩一人时意外重开
  if (active.length < 2) return
  if (!active.every((seat) => room.restartVotes[seat])) return
  // 进入新局布阵前释放掉线座位：掉线玩家无法在布阵阶段确认，保留占位会卡死开局
  for (const seat of occupiedSeats(room)) {
    if (!room.seats[seat]?.connected) {
      const name = room.seats[seat]?.name ?? `${SEAT_NAMES[seat]}玩家`
      clearSeat(room, seat)
      pushLog(room, `${name} 掉线，座位已释放，等待其他玩家加入`)
    }
  }
  ensureHost(room)
  const remaining = occupiedSeats(room)
  // 人数不合法（如仅剩 3 人）时不进入布阵阶段，等待补位或换位，避免卡在无法开局的状态
  if (remaining.length !== 4 && !isDuelPair(remaining)) {
    pushLog(room, '当前人数无法开局，等待其他玩家加入或换位')
    return
  }
  startNextGame(room)
}

const startNextGame = (room: JunqiRoom) => {
  room.status = 'setup'
  // 保留上一局各家阵型，回到布阵阶段后只需确认或微调
  room.confirmed = emptyConfirmed()
  room.game = null
  room.timeline = []
  room.replayEvents = []
  room.duel = false
  room.swapRequest = null
  room.strikes = emptyStrikes()
  room.deadline = null
  room.drawRequester = null
  room.drawVotes = emptyVotes()
  room.drawDeadline = null
  room.drawCooldownUntil = 0
  room.turnRemainingMs = null
  room.replaying = emptyReplaying()
  room.restartVotes = emptyRestartVotes()
  room.takeover = emptyTakeover()
  room.actionLog = []
  room.matchLayouts = null
  room.matchParticipants = []
  room.manualFinish = false
  room.settlementError = null
  room.scores = null
  room.scoreNote = null
  pushLog(room, '所有在线玩家已准备，新的一局开始，已保留上一局布阵，请确认或调整后完成调度')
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

export const buildSnapshot = (
  room: JunqiRoom,
  viewer: Seat | null,
  viewerToken: string | null = null,
): Snapshot => {
  const confirmed = normalizeSeatRecord(room.confirmed, (value) => value === true)
  const replaying = normalizeSeatRecord(room.replaying, (value) => value === true)
  const seats: Array<SeatInfo | null> = room.seats.map((slot, index) => {
    if (!slot) return null
    return {
      seat: index as Seat,
      name: slot.name,
      connected: slot.connected,
      confirmed: confirmed[index as Seat],
      replaying: replaying[index as Seat],
    }
  })

  const publicSpectator = viewer === null && room.status === 'play' && room.visibility !== 'open'
  const layouts = emptyLayouts()
  for (const seat of SEATS) {
    const layout = isPlainRecord(room.layouts) ? room.layouts[seat] : undefined
    if (!isPlainRecord(layout) || Object.keys(layout).length === 0) continue
    // 布阵阶段未完成调度的玩家不向其他人与旁观者展示棋子；
    // 准备新局会保留上一局阵型，未重新确认前不能提前出现在其他玩家棋盘上
    if (room.status === 'setup' && viewer !== seat && !confirmed[seat]) continue
    // 布阵阶段只向本人展示真实棋种，其他玩家与旁观者一律看到翻面占位；开局后才按明暗模式展示
    layouts[seat] =
      room.status === 'end'
        ? { ...layout }
        : room.status === 'setup'
          ? viewer !== null && seat === viewer
            ? { ...layout }
            : maskLayoutPieces(layout)
          : viewer === null
            ? publicSpectator
              ? maskLayoutPieces(layout)
              : { ...layout }
            : maskLayoutFor(
                layout,
                seat,
                viewer,
                room.visibility,
                room.game
                  ? {
                      eliminated: room.game.eliminated,
                      teams: room.game.teams,
                      participants: room.game.participants,
                    }
                  : undefined,
              )
  }

  const game =
    !room.game
      ? null
      : room.status === 'end'
        ? cloneGame(room.game)
        : viewer === null
          ? publicSpectator
            ? maskGameForPublic(room.game, room.visibility)
            : cloneGame(room.game)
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
    matchParticipants: sanitizeRestoredParticipants(room.matchParticipants),
    spectators: Array.isArray(room.spectators)
      ? room.spectators.map((slot) => ({ name: slot.name, connected: slot.connected }))
      : [],
    layouts,
    confirmed,
    game,
    timeline: room.status === 'end' ? (Array.isArray(room.timeline) ? room.timeline : []) : null,
    duel: room.duel === true,
    swapRequest: room.swapRequest ? { ...room.swapRequest } : null,
    strikes: normalizeSeatRecord(room.strikes, (value) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0,
    ),
    deadline: room.deadline,
    drawRequester: room.drawRequester,
    drawVotes: normalizeSeatRecord(room.drawVotes, (value) =>
      typeof value === 'boolean' ? value : null,
    ),
    drawDeadline: room.drawDeadline,
    restartVotes: normalizeSeatRecord(room.restartVotes, (value) => value === true),
    takeover: normalizeSeatRecord(room.takeover, (value) => value === true),
    yourToken: viewerToken,
    chat: sanitizeRestoredChat(room.chat),
    logs: sanitizeRestoredLogs(room.logs),
    replayEvents: sanitizeRestoredReplayEvents(
      room.replayEvents,
      Math.max(0, room.timeline.length - 1),
    ),
    scores: sanitizeRestoredScores(room.scores),
    scoreNote: room.scoreNote,
  }
}
