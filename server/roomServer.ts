import type { IncomingMessage, Server as HttpServer } from 'node:http'
import type { Http2SecureServer } from 'node:http2'
import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { WebSocket, WebSocketServer } from 'ws'
import { RULES_VERSION, type ClientMessage, type ErrorMessage } from '../src/net/protocol.ts'
import {
  TAKEOVER_AI_BUDGET_MS,
  applyTakeoverMove,
  buildSnapshot,
  cancelLayout,
  createRoom,
  ensureHost,
  exportRatings,
  importRatings,
  joinRoom,
  joinSpectator,
  isTakeoverResultCurrent,
  leaveRoom,
  markConnected,
  markReconnected,
  markSpectatorConnected,
  normalizeRestoredRoom,
  recordSecurityEvent,
  removeSpectator,
  renameSeat,
  requestRoomDraw,
  requestSwap,
  respondSwap,
  restartRoom,
  resumeRoomAfterRestore,
  rollbackTokenRotation,
  rotateRoomTokens,
  rotateSeatToken,
  roomMove,
  roomPass,
  roomSurrender,
  seatOfToken,
  sendChat,
  setReplayStatus,
  setTakeover,
  submitLayout,
  summarizeRoom,
  takeoverSeatOf,
  timeoutRoom,
  voteRoomDraw,
  type JunqiRoom,
} from './room.ts'
import { PERSIST_SCHEMA_VERSION, Persistence, type PersistedState } from './persist.ts'
import { SlidingWindowLimiter } from './rateLimit.ts'
import { parseClientMessage } from './messageValidation.ts'
import { collectHistoryRecords } from '../src/game/aiBelief.ts'
import { getAllLegalMoves } from '../src/game/moves.ts'
import { MAX_PLAYER_NAME_LENGTH, truncateGrapheme } from '../src/lib/text.ts'
import type { GameState, Seat } from '../src/game/types.ts'
import { AiWorkerPool } from './aiWorkerPool.ts'

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_CLEANUP_MS = 60_000
// 服务重启后给房间更长的恢复时间，避免玩家还没打开页面就被清理
const RESTORED_ROOM_GRACE_MS = 10 * 60_000
// 进行中对局全员掉线时，等待回合超时 / 重连结算跑完，不能在 60 秒空房清理时直接销毁
const PLAY_ROOM_CLEANUP_MS = RESTORED_ROOM_GRACE_MS
// 掉线玩家开启 AI 代管后，稍微停顿再代走，避免瞬间连续行动
const TAKEOVER_DELAY_MS = 1200
export const MAX_WS_PAYLOAD_BYTES = 64 * 1024
const DEFAULT_WS_HEARTBEAT_INTERVAL_MS = 30_000
const MAX_PROCESSED_ACTION_IDS = 256
const TOKEN_ROTATION_RETRY_MS = 1000

interface ConnState {
  roomId: string | null
  token: string
  spectating: boolean
  spectatingName: string
  // 绑定身份后的限流键（玩家按房间 + 座位、旁观按房间 + 旁观身份，跨重连与令牌轮换共享）；
  // 未绑定时按连接独立短窗口限流，并叠加较宽松的来源 IP 总窗口与独立的 IP 建房窗口
  identityKey: string | null
  // 同令牌已入座时以旁观身份进入的连接：开局令牌轮换后旧令牌不再对应座位 / 旁观槽，
  // 保留该标记使其仍能发言，但绝不接收轮换后的座位凭证
  spectatorSeatToken: string | null
  anonymousKey: string
  ipKey: string
  isAlive: boolean
  processedActionIds: Set<string>
}

interface PendingTakeover {
  id: number
  room: JunqiRoom
  game: GameState
  seat: Seat
  gameVersion: number
}

const rooms = new Map<string, JunqiRoom>()
const turnTimers = new Map<string, ReturnType<typeof setTimeout>>()
const takeoverTimers = new Map<string, ReturnType<typeof setTimeout>>()
const takeoverKeys = new Map<string, string>()
const takeoverJobs = new Map<string, PendingTakeover>()
// 同一旁观令牌可能被多个标签页共用：按房间 + 令牌记录活跃连接，全部断开才标记离线
const spectatorConnections = new Map<string, Set<WebSocket>>()
let aiWorkerPool: AiWorkerPool | null = null
const cleanupTimers = new Map<string, ReturnType<typeof setTimeout>>()
const restoredCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>()
const tokenRotationRetryTimers = new Map<string, ReturnType<typeof setTimeout>>()
type TokenRotationRetry =
  | { kind: 'initial' }
  | { kind: 'reconnect'; seat: Seat; oldToken: string; ws: WebSocket }
const tokenRotationRetries = new Map<string, Map<string, TokenRotationRetry>>()
const reconnectRetryKey = (seat: Seat, oldToken: string): string => `reconnect:${seat}:${oldToken}`
const ensureTokenRotationRetries = (roomId: string): Map<string, TokenRotationRetry> => {
  let entries = tokenRotationRetries.get(roomId)
  if (!entries) {
    entries = new Map()
    tokenRotationRetries.set(roomId, entries)
  }
  return entries
}
const connectionState = new WeakMap<WebSocket, ConnState>()
const actionLimiter = new SlidingWindowLimiter(12, 1000)
// 单连接未绑定身份窗口 12/秒之外的安全护栏：IP 总窗口放宽，避免同 NAT / 多标签并发开局误伤；
// 建房单独按 IP 限制 12/秒，防止反复 create 重绑身份键绕过限流
const ipActionLimiter = new SlidingWindowLimiter(60, 1000)
const createRoomLimiter = new SlidingWindowLimiter(12, 1000)
const rateLoggedAt = new Map<string, number>()
let wss: WebSocketServer | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let persistence: Persistence | null = null
let stateRestored = false
let shutdownHooked = false
let shuttingDown = false

const getPersistence = (): Persistence | null => {
  if (shuttingDown) return null
  if (!persistence) {
    const configuredDir = process.env.JUNQI_DATA_DIR?.trim()
    const dataDir = configuredDir
      ? resolve(configuredDir)
      : resolve(process.cwd(), 'server', 'data')
    persistence = new Persistence(dataDir)
  }
  return persistence
}

const buildPersistedState = (): PersistedState => ({
  schemaVersion: PERSIST_SCHEMA_VERSION,
  rulesVersion: RULES_VERSION,
  rooms: Array.from(rooms.values()),
  ratings: exportRatings(),
})

const persistSoon = () => {
  if (shuttingDown) return
  getPersistence()?.scheduleSave(buildPersistedState)
}
// 返回本次是否成功落盘；令牌轮换等关键节点据此决定是否下发新凭证。
const persistNow = (): boolean => {
  if (shuttingDown) return true
  return getPersistence()?.saveNow(buildPersistedState) ?? true
}

const cloneRoomState = (room: JunqiRoom): JunqiRoom =>
  JSON.parse(JSON.stringify(room)) as JunqiRoom

const restoreRoomState = (room: JunqiRoom, snapshot: JunqiRoom) => {
  const copy = JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>
  const target = room as unknown as Record<string, unknown>
  for (const key of Object.keys(target)) {
    if (!(key in copy)) delete target[key]
  }
  Object.assign(target, copy)
}

interface RoomRollback {
  state: {
    roomId: string | null
    token: string
    spectating: boolean
    spectatingName: string
    identityKey: string | null
    spectatorSeatToken: string | null
  }
  ratings: Record<string, number>
  rooms: Map<string, JunqiRoom>
}

const captureRoomRollback = (
  targetRooms: JunqiRoom[],
  state: ConnState,
): RoomRollback => ({
  state: {
    roomId: state.roomId,
    token: state.token,
    spectating: state.spectating,
    spectatingName: state.spectatingName,
    identityKey: state.identityKey,
    spectatorSeatToken: state.spectatorSeatToken,
  },
  ratings: exportRatings(),
  rooms: new Map(targetRooms.map((room) => [room.id, cloneRoomState(room)])),
})

const restoreRoomRollback = (rollback: RoomRollback, state: ConnState, ws: WebSocket) => {
  importRatings(rollback.ratings)
  rollback.rooms.forEach((snapshot, roomId) => {
    const room = rooms.get(roomId)
    if (room) restoreRoomState(room, snapshot)
  })
  state.roomId = rollback.state.roomId
  state.token = rollback.state.token
  state.spectating = rollback.state.spectating
  state.spectatingName = rollback.state.spectatingName
  state.identityKey = rollback.state.identityKey
  state.spectatorSeatToken = rollback.state.spectatorSeatToken
  if (state.spectating && state.roomId) {
    trackSpectator(state.roomId, state.token, ws)
  }
}

const spectatorTrackKey = (roomId: string, token: string): string => `${roomId}:${token}`

const trackSpectator = (roomId: string, token: string, ws: WebSocket) => {
  const key = spectatorTrackKey(roomId, token)
  let set = spectatorConnections.get(key)
  if (!set) {
    set = new Set<WebSocket>()
    spectatorConnections.set(key, set)
  }
  set.add(ws)
}

// 返回是否已无活跃连接（true 可标记离线）；仍有其他连接时保留在线状态。
const untrackSpectator = (roomId: string, token: string, ws: WebSocket): boolean => {
  const key = spectatorTrackKey(roomId, token)
  const set = spectatorConnections.get(key)
  if (!set) return true
  set.delete(ws)
  if (set.size === 0) {
    spectatorConnections.delete(key)
    return true
  }
  return false
}

const clearSpectatorTrack = (roomId: string, token: string) => {
  spectatorConnections.delete(spectatorTrackKey(roomId, token))
}

// 单连接离开旁观：仅当该房间 + 令牌已无其他活跃标签页时才移除旁观槽位
const leaveSpectatorConnection = (room: JunqiRoom, token: string, ws: WebSocket) => {
  if (untrackSpectator(room.id, token, ws)) removeSpectator(room, token)
}
const closePersistence = () => {
  if (shuttingDown) return
  // 先阻止迟到事件再次广播或重建数据库，再释放连接、定时器与 SQLite。
  shuttingDown = true
  if (heartbeatTimer) clearInterval(heartbeatTimer)
  heartbeatTimer = null
  const timerStores = [
    turnTimers,
    takeoverTimers,
    cleanupTimers,
    restoredCleanupTimers,
    tokenRotationRetryTimers,
  ]
  for (const store of timerStores) {
    for (const timer of store.values()) clearTimeout(timer)
    store.clear()
  }
  tokenRotationRetries.clear()
  takeoverKeys.clear()
  takeoverJobs.clear()
  spectatorConnections.clear()
  const workerPool = aiWorkerPool
  aiWorkerPool = null
  void workerPool?.close()

  const socketServer = wss
  wss = null
  if (socketServer) {
    for (const client of socketServer.clients) client.terminate()
    socketServer.close()
  }

  const current = persistence
  persistence = null
  stateRestored = false
  current?.close()
  rooms.clear()
  actionLimiter.reset()
  ipActionLimiter.reset()
  createRoomLimiter.reset()
  rateLoggedAt.clear()
}

const sanitizeName = (name: unknown, fallback: string): string => {
  const text =
    typeof name === 'string' ? truncateGrapheme(name.trim(), MAX_PLAYER_NAME_LENGTH) : ''
  return text || fallback
}

const sanitizeToken = (token: unknown): string =>
  typeof token === 'string' ? token.slice(0, 64) : ''

// 旁观者身份键只保存令牌摘要，避免令牌原文进入键名或日志
const tokenDigest = (token: string): string =>
  createHash('sha256').update(token).digest('hex').slice(0, 16)

// 兜底访客令牌：加入随机 UUID 避免同毫秒并发创建出相同身份凭证
export const generateGuestToken = (): string =>
  `guest-${Date.now().toString(36)}-${randomUUID()}`

// 玩家按房间 + 座位绑定稳定身份，令牌轮换与多次重连仍共用同一限流窗口
const seatRateKey = (roomId: string, seat: Seat): string => `room:${roomId}:seat:${seat}`

// 旁观令牌不随对局轮换，按房间 + 令牌摘要隔离不同房间与不同旁观身份
const spectatorRateKey = (roomId: string, token: string): string =>
  `room:${roomId}:spectator:${tokenDigest(token)}`

const ROOM_ID_SPACE = ROOM_ALPHABET.length ** 4
let fallbackRoomIdSeed = 0

const encodeRoomId = (value: number): string => {
  let rest = ((Math.trunc(value) % ROOM_ID_SPACE) + ROOM_ID_SPACE) % ROOM_ID_SPACE
  let id = ''
  for (let i = 0; i < 4; i += 1) {
    id = ROOM_ALPHABET[rest % ROOM_ALPHABET.length] + id
    rest = Math.floor(rest / ROOM_ALPHABET.length)
  }
  return id
}

const generateRoomId = (): string => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let id = ''
    for (let i = 0; i < 4; i += 1) {
      id += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)]
    }
    if (!rooms.has(id)) return id
  }
  // 随机重试耗尽：回退码仍保持 4 位并与客户端 cleanRoomCode 一致，
  // 且必须通过唯一性校验，绝不复用 / 覆盖已有房间
  const seed = (Date.now() + fallbackRoomIdSeed++) % ROOM_ID_SPACE
  for (let attempt = 0; attempt < ROOM_ID_SPACE; attempt += 1) {
    const id = encodeRoomId((seed + attempt) % ROOM_ID_SPACE)
    if (!rooms.has(id)) return id
  }
  throw new Error('房间码已用尽')
}

const sendJson = (ws: WebSocket, value: unknown) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value))
}

const sendError = (ws: WebSocket, message: string) => {
  const payload: ErrorMessage = { type: 'error', message }
  sendJson(ws, payload)
}

const roomSockets = (roomId: string): WebSocket[] => {
  if (!wss) return []
  return [...wss.clients].filter((client) => {
    const state = connectionState.get(client)
    return client.readyState === WebSocket.OPEN && state?.roomId === roomId
  })
}

// 座位互换后按当前房间 + 实际座位重算连接限流身份，避免键仍指向旧座位
const syncRoomIdentityKeys = (room: JunqiRoom) => {
  for (const client of roomSockets(room.id)) {
    const state = connectionState.get(client)
    if (!state || state.roomId !== room.id) continue
    if (state.spectating) {
      state.identityKey = spectatorRateKey(room.id, state.token)
      continue
    }
    const seat = seatOfToken(room, state.token)
    state.identityKey = seat === null ? null : seatRateKey(room.id, seat)
  }
}

const scheduleTurnTimer = (room: JunqiRoom) => {  const existing = turnTimers.get(room.id)
  if (existing) clearTimeout(existing)
  turnTimers.delete(room.id)
  if (room.status !== 'play') return
  const target = room.drawRequester !== null ? room.drawDeadline : room.deadline
  if (target === null) return

  const delay = Math.max(0, target - Date.now()) + 30
  const timer = setTimeout(() => {
    turnTimers.delete(room.id)
    if (!rooms.has(room.id)) return
    const changed = timeoutRoom(room)
    if (changed) {
      broadcast(room)
    } else {
      scheduleTurnTimer(room)
    }
  }, delay)
  timer.unref?.()
  turnTimers.set(room.id, timer)
}

const deleteRoom = (roomId: string) => {
  const room = rooms.get(roomId)
  if (!room) return
  for (const spectator of room.spectators) clearSpectatorTrack(roomId, spectator.token)
  rooms.delete(roomId)
  const timerStores = [turnTimers, takeoverTimers, cleanupTimers, restoredCleanupTimers]
  timerStores.forEach((store) => {
    const timer = store.get(roomId)
    if (timer) clearTimeout(timer)
    store.delete(roomId)
  })
  clearTokenRotationRetry(roomId)
  takeoverKeys.delete(roomId)
  takeoverJobs.delete(roomId)
  persistNow()
}

const scheduleRoomCleanup = (room: JunqiRoom) => {
  const existing = cleanupTimers.get(room.id)
  if (existing) clearTimeout(existing)
  cleanupTimers.delete(room.id)
  if (roomSockets(room.id).length > 0) return
  // 进行中对局保留更长宽限，等待掉线回合超时 / 重连结算；布阵空房仍按 60 秒清理
  const delay = room.status === 'play' ? PLAY_ROOM_CLEANUP_MS : ROOM_CLEANUP_MS
  const timer = setTimeout(() => {
    cleanupTimers.delete(room.id)
    if (roomSockets(room.id).length > 0) return
    deleteRoom(room.id)
  }, delay)
  timer.unref?.()
  cleanupTimers.set(room.id, timer)
}

const scheduleRestoredCleanup = (room: JunqiRoom) => {
  const existing = restoredCleanupTimers.get(room.id)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    restoredCleanupTimers.delete(room.id)
    if (roomSockets(room.id).length > 0) return
    deleteRoom(room.id)
  }, RESTORED_ROOM_GRACE_MS)
  timer.unref?.()
  restoredCleanupTimers.set(room.id, timer)
}

const cancelRestoredCleanup = (roomId: string) => {
  const timer = restoredCleanupTimers.get(roomId)
  if (timer) clearTimeout(timer)
  restoredCleanupTimers.delete(roomId)
}

const restorePersistedState = () => {
  if (shuttingDown || stateRestored) return
  stateRestored = true
  const store = getPersistence()
  if (!store) return
  const loaded = store.load()
  if (!loaded) return
  if (loaded.schemaVersion !== PERSIST_SCHEMA_VERSION) return
  importRatings(loaded.ratings)
  if (loaded.rulesVersion !== RULES_VERSION) {
    console.warn('[junqi] 联机规则版本已变化，旧房间不再恢复，联机积分已保留')
    // 清理掉不再兼容的旧房间，只保留积分
    persistNow()
    return
  }
  let restored = 0
  loaded.rooms.forEach((room) => {
    try {
      if (rooms.has(room.id)) return
      if (!normalizeRestoredRoom(room)) return
      rooms.set(room.id, room)
      scheduleRestoredCleanup(room)
      // 重启前已开启的 AI 代管：恢复时立即完成当前回合，后续回合仍按标准调度续跑
      if (takeoverSeatOf(room) !== null) runFallbackTakeover(room)
      scheduleTakeoverTimer(room)
      restored += 1
    } catch (error) {
      // 单条损坏 / 残缺记录跳过，不拖垮整个服务启动
      const reason = error instanceof Error ? error.message : String(error)
      console.warn(`[junqi] 跳过损坏的联机房间 ${room?.id ?? '-'}：${reason}`)
    }
  })
  if (restored > 0) console.log(`[junqi] 已恢复 ${restored} 个联机房间`)
}

// 过载或 Worker 失败时只使用当前座位的合法着法，不评估敌方真实棋种。
const runFallbackTakeover = (room: JunqiRoom): boolean => {
  const seat = takeoverSeatOf(room)
  if (seat === null || !room.game) return false
  const moves = getAllLegalMoves(room.game, seat)
  if (moves.length === 0) return false
  const move = moves[Math.floor(Math.random() * moves.length)] ?? moves[0]
  return applyTakeoverMove(room, move)
}

const startTakeoverWorker = (room: JunqiRoom) => {
  if (shuttingDown || rooms.get(room.id) !== room) return
  const seat = takeoverSeatOf(room)
  const game = room.game
  if (seat === null || !game) return
  const gameVersion = room.actionLog.length
  const pool = (aiWorkerPool ??= new AiWorkerPool({ maxWorkers: 2, maxQueue: 8 }))
  let handle: ReturnType<AiWorkerPool['submit']> = null
  try {
    handle = pool.submit({
      game,
      seat,
      visibility: room.visibility,
      records: collectHistoryRecords(game, room.timeline),
      timeBudgetMs: TAKEOVER_AI_BUDGET_MS,
    })
  } catch {
    handle = null
  }
  // 池和队列均满载：立即走轻量合法着法，避免在主线程执行深度搜索
  if (!handle) {
    if (runFallbackTakeover(room)) broadcast(room)
    return
  }

  const context: PendingTakeover = { id: handle.id, room, game, seat, gameVersion }
  takeoverJobs.set(room.id, context)
  void handle.result.then((move) => {
    if (takeoverJobs.get(room.id) !== context) return
    takeoverJobs.delete(room.id)
    if (shuttingDown || rooms.get(room.id) !== room) return
    if (!isTakeoverResultCurrent(room, game, seat, gameVersion)) {
      // 当前回合已经变化，旧结果丢弃；如仍需要代管，按新局面重新排队
      scheduleTakeoverTimer(room)
      return
    }
    let moved = applyTakeoverMove(room, move)
    if (!moved) moved = runFallbackTakeover(room)
    if (moved) broadcast(room)
  })
}

const scheduleTakeoverTimer = (room: JunqiRoom) => {
  const seat = takeoverSeatOf(room)
  const key = seat === null ? '' : `${seat}:${room.actionLog.length}`
  const existing = takeoverTimers.get(room.id)
  const existingKey = takeoverKeys.get(room.id)
  if (seat === null) {
    if (existing) clearTimeout(existing)
    takeoverTimers.delete(room.id)
    takeoverKeys.delete(room.id)
    takeoverJobs.delete(room.id)
    return
  }
  // 同一房间同时最多一个 Worker 任务；局面变化会在旧结果返回后重新调度
  if (takeoverJobs.has(room.id)) return
  // 同一座位同一操作版本已经安排过代走时不重复刷新，避免聊天广播不断推迟 AI
  if (existing && existingKey === key) return
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    takeoverTimers.delete(room.id)
    takeoverKeys.delete(room.id)
    startTakeoverWorker(room)
  }, TAKEOVER_DELAY_MS)
  timer.unref?.()
  takeoverTimers.set(room.id, timer)
  takeoverKeys.set(room.id, key)
}

const clearTokenRotationRetry = (roomId: string) => {
  const timer = tokenRotationRetryTimers.get(roomId)
  if (timer) clearTimeout(timer)
  tokenRotationRetryTimers.delete(roomId)
  tokenRotationRetries.delete(roomId)
}

const deleteTokenRotationRetryEntry = (roomId: string, key: string) => {
  const entries = tokenRotationRetries.get(roomId)
  if (!entries) return
  entries.delete(key)
  if (entries.size > 0) return
  tokenRotationRetries.delete(roomId)
  const timer = tokenRotationRetryTimers.get(roomId)
  if (timer) clearTimeout(timer)
  tokenRotationRetryTimers.delete(roomId)
}

// 对局开始时轮换令牌：先同步所有在线连接，再广播新令牌；落盘失败时回滚，不下发未落盘凭证
const applyPendingTokenRotation = (room: JunqiRoom): boolean => {
  if (!room.pendingTokenRotation) return true
  const activeTokens = new Set<string>()
  for (const client of roomSockets(room.id)) {
    const state = connectionState.get(client)
    if (state && !state.spectating) activeTokens.add(state.token)
  }
  const rotation = rotateRoomTokens(room, activeTokens)
  room.pendingTokenRotation = false
  const saved = persistNow()
  if (!saved) {
    rollbackTokenRotation(room, rotation)
    const entries = ensureTokenRotationRetries(room.id)
    if (!entries.has('initial')) {
      recordSecurityEvent(room, '令牌轮换落盘失败，已恢复旧令牌')
      entries.set('initial', { kind: 'initial' })
    }
    scheduleTokenRotationRetry(room)
    return false
  }
  deleteTokenRotationRetryEntry(room.id, 'initial')
  for (const client of roomSockets(room.id)) {
    const state = connectionState.get(client)
    // 旁观连接保持自身令牌，绝不接收玩家座位轮换后的新凭证
    if (!state || state.spectating) continue
    const next = rotation.get(state.token)
    if (next) state.token = next
  }
  if ((tokenRotationRetries.get(room.id)?.size ?? 0) > 0) scheduleTokenRotationRetry(room)
  return true
}

// 落盘恢复后自动补做待重试的令牌轮换（按座位 / 令牌分别保存，互不覆盖）
const scheduleTokenRotationRetry = (room: JunqiRoom) => {
  if (shuttingDown || tokenRotationRetryTimers.has(room.id)) return
  const timer = setTimeout(() => {
    tokenRotationRetryTimers.delete(room.id)
    if (shuttingDown) return
    const current = rooms.get(room.id)
    if (!current || current !== room) {
      tokenRotationRetries.delete(room.id)
      return
    }
    const entries = tokenRotationRetries.get(room.id)
    if (!entries || entries.size === 0) return
    let changed = false
    if (entries.has('initial')) {
      room.pendingTokenRotation = true
      if (!applyPendingTokenRotation(room)) return
      changed = true
    }
    const pendingEntries = [...(tokenRotationRetries.get(room.id)?.entries() ?? [])]
    let stillLocked = false
    for (const [key, request] of pendingEntries) {
      if (request.kind !== 'reconnect') continue
      const seat = seatOfToken(room, request.oldToken)
      if (seat === null) {
        deleteTokenRotationRetryEntry(room.id, key)
        continue
      }
      const holders = roomSockets(room.id).filter((client) => {
        const state = connectionState.get(client)
        return (
          state !== undefined &&
          state.roomId === room.id &&
          !state.spectating &&
          state.token === request.oldToken
        )
      })
      if (holders.length === 0) {
        deleteTokenRotationRetryEntry(room.id, key)
        continue
      }
      const nextToken = rotateSeatToken(room, seat)
      const rotation = new Map<string, string>([[request.oldToken, nextToken]])
      if (!persistNow()) {
        rollbackTokenRotation(room, rotation)
        stillLocked = true
        break
      }
      deleteTokenRotationRetryEntry(room.id, key)
      const target = holders.includes(request.ws) ? request.ws : holders[0]
      for (const client of holders) {
        if (client === target) continue
        const other = connectionState.get(client)
        if (!other) continue
        other.roomId = null
        other.spectating = false
        other.spectatingName = ''
        other.identityKey = null
        other.spectatorSeatToken = null
        sendJson(client, {
          type: 'error',
          code: 'session-replaced',
          message: '你的座位已在其他标签页登录，当前连接已退出房间',
        })
      }
      const targetState = connectionState.get(target)
      if (targetState) {
        targetState.token = nextToken
        targetState.identityKey = seatRateKey(room.id, seat)
      }
      changed = true
    }
    const remaining = tokenRotationRetries.get(room.id)
    if (remaining && remaining.size > 0) {
      scheduleTokenRotationRetry(room)
    } else if (!stillLocked) {
      tokenRotationRetries.delete(room.id)
    }
    if (changed) broadcast(room)
  }, TOKEN_ROTATION_RETRY_MS)
  timer.unref?.()
  tokenRotationRetryTimers.set(room.id, timer)
}

// 旁观快照绝不下发可能污染共享座位令牌的值：
// 若旁观令牌本身是（或曾是）座位令牌，yourToken 一律为 null；
// 独立旁观令牌则照常回传自身令牌，保持多标签旁观重连语义。
const spectatorViewerToken = (room: JunqiRoom, state: ConnState): string | null =>
  state.spectatorSeatToken !== null || seatOfToken(room, state.token) !== null ? null : state.token

export const broadcast = (room: JunqiRoom) => {
  if (shuttingDown) return
  applyPendingTokenRotation(room)
  for (const client of roomSockets(room.id)) {
    const state = connectionState.get(client)
    if (!state) continue
    if (state.spectating) {
      sendJson(client, buildSnapshot(room, null, spectatorViewerToken(room, state)))
      continue
    }
    const seat = seatOfToken(room, state.token)
    if (seat === null) continue
    sendJson(client, buildSnapshot(room, seat, state.token))
  }
  scheduleTurnTimer(room)
  scheduleTakeoverTimer(room)
  scheduleRoomCleanup(room)
  persistSoon()
  // 结算会立即改变积分，必须同步落盘
  if (room.status === 'end') persistNow()
}

const currentRoom = (state: ConnState): JunqiRoom | null =>
  state.roomId ? rooms.get(state.roomId) ?? null : null

const applyAction = (
  ws: WebSocket,
  state: ConnState,
  room: JunqiRoom,
  run: () => string | null,
  actionId?: string,
): boolean => {
  const error = run()
  if (error) {
    sendError(ws, error)
    return false
  }
  // 仅在动作成功后记录幂等 id：失败请求占用 id 会导致同 id 重试被静默吞掉
  if (actionId) {
    state.processedActionIds.add(actionId)
    if (state.processedActionIds.size > MAX_PROCESSED_ACTION_IDS) {
      const oldest = state.processedActionIds.values().next().value
      if (oldest) state.processedActionIds.delete(oldest)
    }
  }
  broadcast(room)
  return true
}

const sendCurrentSnapshot = (ws: WebSocket, state: ConnState, room: JunqiRoom) => {
  if (state.spectating) {
    sendJson(ws, buildSnapshot(room, null, spectatorViewerToken(room, state)))
    return
  }
  const seat = seatOfToken(room, state.token)
  if (seat !== null) sendJson(ws, buildSnapshot(room, seat, state.token))
}

const dispatch = (ws: WebSocket, state: ConnState, message: ClientMessage) => {
  const sendRateLimited = (logKey: string) => {
    const room = currentRoom(state)
    const now = Date.now()
    if (room && now - (rateLoggedAt.get(logKey) ?? 0) > 5000) {
      rateLoggedAt.set(logKey, now)
      const seat = seatOfToken(room, state.token)
      const who = seat !== null ? (room.seats[seat]?.name ?? '玩家') : '旁观者'
      recordSecurityEvent(room, `${who} 操作过于频繁，已拒绝请求`)
    }
    sendError(ws, '操作过于频繁，请稍后再试')
  }
  // 已绑定身份的房内消息只查身份窗口，不叠加来源 IP 总窗口（与 README 口径一致）；
  // 未绑定消息与入房 / 建房请求仍受来源 IP 总窗口保护
  const boundRoomAction =
    state.identityKey !== null && message.type !== 'create' && message.type !== 'join'
  if (!boundRoomAction && !ipActionLimiter.allow(state.ipKey)) {
    sendRateLimited(`ip:${state.ipKey}`)
    return
  }
  if (message.type === 'create' && !createRoomLimiter.allow(state.ipKey)) {
    sendRateLimited(`create:${state.ipKey}`)
    return
  }
  // 已绑定身份只查令牌摘要键，避免同 NAT 再叠加 IP 计数；未绑定消息按连接独立限流
  const rateKey = state.identityKey ?? state.anonymousKey
  if (!actionLimiter.allow(rateKey)) {
    sendRateLimited(rateKey)
    return
  }

  const token = sanitizeToken((message as { token?: string }).token)

  switch (message.type) {
    case 'rooms': {
      const list = [...rooms.values()]
        .map(summarizeRoom)
        .sort((a, b) => a.id.localeCompare(b.id))
      sendJson(ws, { type: 'room-list', rooms: list })
      return
    }
    case 'create': {
      if (message.version !== RULES_VERSION) {
        sendError(ws, '客户端版本已更新，请刷新页面后重新加入')
        return
      }
      const previousState = {
        roomId: state.roomId,
        token: state.token,
        spectating: state.spectating,
        spectatingName: state.spectatingName,
        identityKey: state.identityKey,
      }
      const previous = state.roomId ? currentRoom(state) : null
      const rollback = previous ? captureRoomRollback([previous], state) : null
      if (state.roomId) {
        state.roomId = null
        state.identityKey = null
        if (previous) {
          if (state.spectating) {
            leaveSpectatorConnection(previous, state.token, ws)
          } else {
            leaveRoom(previous, state.token)
          }
          broadcast(previous)
        }
      }
      state.spectating = false
      state.spectatingName = ''
      state.spectatorSeatToken = null
      const roomId = generateRoomId()
      const room = createRoom(
        roomId,
        token || generateGuestToken(),
        sanitizeName(message.name, '房主'),
        message.visibility,
      )
      rooms.set(roomId, room)
      state.roomId = roomId
      state.token = room.seats[0]?.token ?? ''
      state.identityKey = seatRateKey(roomId, 0)
      if (!persistNow()) {
        rooms.delete(roomId)
        if (previous && rollback) {
          restoreRoomRollback(rollback, state, ws)
          broadcast(previous)
        } else {
          state.roomId = previousState.roomId
          state.token = previousState.token
          state.spectating = previousState.spectating
          state.spectatingName = previousState.spectatingName
          state.identityKey = previousState.identityKey
        }
        sendError(ws, '创建房间失败，请稍后重试')
        return
      }
      broadcast(room)
      return
    }
    case 'join': {
      if (message.version !== RULES_VERSION) {
        sendError(ws, '客户端版本已更新，请刷新页面后重新加入')
        return
      }
      const roomId = String(message.roomId ?? '').trim().toUpperCase()
      const room = rooms.get(roomId)
      if (!room) {
        sendError(ws, '房间不存在或已经关闭')
        return
      }
      const previous = state.roomId ? currentRoom(state) : null
      const previousSpectating = state.spectating
      const asSpectator = Boolean(message.spectate)
      const existingSeat = asSpectator ? null : seatOfToken(room, token)
      const sameRoomPreviousSeat =
        previous !== null && previous.id === roomId && !previousSpectating && existingSeat === null
          ? seatOfToken(room, state.token)
          : null
      const existingSpectator = asSpectator
        ? room.spectators.some((slot) => slot.token === token)
        : false
      const wasConnected = existingSeat !== null && (room.seats[existingSeat]?.connected ?? false)
      const playerName = sanitizeName(message.name, asSpectator ? '旁观者' : '玩家')
      const rollbackRooms = previous && previous.id !== roomId ? [room, previous] : [room]
      // 先校验并完成目标房间的加入，失败时保持原房间与进行中的对局不受影响
      if (asSpectator) {
        const rollback = captureRoomRollback(rollbackRooms, state)
        const sameRoomPreviousSpectatorToken =
          previous !== null &&
          previous.id === roomId &&
          previousSpectating &&
          state.token !== token
            ? state.token
            : null
        const result = joinSpectator(room, token, playerName, sameRoomPreviousSpectatorToken)
        if (!result.ok) {
          sendError(ws, result.error)
          return
        }
        // 同房旁观重连（同令牌）保留原身份；换令牌或切换身份时释放旧旁观槽位
        const keepIdentity = previous !== null && previous.id === roomId && previousSpectating && existingSpectator
        if (previous && !keepIdentity) {
          state.roomId = null
          state.identityKey = null
          if (previousSpectating) {
            leaveSpectatorConnection(previous, state.token, ws)
          } else {
            leaveRoom(previous, state.token)
          }
          broadcast(previous)
        }
        state.roomId = roomId
        state.token = token
        state.spectating = true
        state.spectatingName = playerName
        state.identityKey = spectatorRateKey(roomId, token)
        state.spectatorSeatToken =
          !room.spectators.some((slot) => slot.token === token) && seatOfToken(room, token) !== null
            ? token
            : null
        if (!persistNow()) {
          restoreRoomRollback(rollback, state, ws)
          if (previous) broadcast(previous)
          sendError(ws, '加入房间失败，请稍后重试')
          return
        }
        trackSpectator(roomId, token, ws)
      } else {
        // 同房换新令牌重入会替换 / 迁移旧座位凭证，落盘失败时需要回滚到旧令牌与旧座位
        const nonReconnectRollback =
          existingSeat === null ? captureRoomRollback(rollbackRooms, state) : null
        const sameRoomReentry = sameRoomPreviousSeat !== null && existingSeat === null
        const result = joinRoom(room, token, playerName, sameRoomPreviousSeat)
        if (!result.ok) {
          sendError(ws, result.error)
          return
        }
        const reconnecting = existingSeat !== null
        const keepIdentity = previous !== null && previous.id === roomId && !previousSpectating && reconnecting
        if (previous && !keepIdentity) {
          state.roomId = null
          state.identityKey = null
          if (previousSpectating) {
            leaveSpectatorConnection(previous, state.token, ws)
          } else {
            leaveRoom(previous, state.token)
          }
          broadcast(previous)
        }
        state.roomId = roomId
        state.spectating = false
        state.spectatingName = ''
        state.spectatorSeatToken = null
        // 以房间 + 座位绑定稳定身份：同座位断线重连与令牌轮换仍共用原限流窗口
        state.identityKey = seatRateKey(roomId, result.seat)
        if (reconnecting) {
          // 重连后轮换令牌：先落盘再启用新令牌，失败则回滚并继续用旧令牌服务，绝不下发未落盘凭证
          const oldToken = room.seats[existingSeat]?.token ?? token
          const nextToken = rotateSeatToken(room, existingSeat)
          const rotation = new Map<string, string>([[oldToken, nextToken]])
          if (persistNow()) {
            state.token = nextToken
            deleteTokenRotationRetryEntry(roomId, reconnectRetryKey(existingSeat, oldToken))
            clearSpectatorTrack(roomId, oldToken)
            // 新令牌已落盘，通知本房间仍持有旧令牌的其他玩家连接（如旧标签页）退出；
            // 旁观连接保持旁观身份，不参与座位顶号
            for (const client of roomSockets(room.id)) {
              if (client === ws) continue
              const other = connectionState.get(client)
              if (
                !other ||
                other.roomId !== room.id ||
                other.spectating ||
                other.token !== oldToken
              ) {
                continue
              }
              other.roomId = null
              other.spectating = false
              other.spectatingName = ''
              other.identityKey = null
              other.spectatorSeatToken = null
              sendJson(client, {
                type: 'error',
                code: 'session-replaced',
                message: '你的座位已在其他标签页登录，当前连接已退出房间',
              })
            }
          } else {
            rollbackTokenRotation(room, rotation)
            state.token = oldToken
            const retryKey = reconnectRetryKey(result.seat, oldToken)
            const retryEntries = ensureTokenRotationRetries(room.id)
            if (!retryEntries.has(retryKey)) {
              recordSecurityEvent(room, '重连令牌轮换落盘失败，已恢复旧令牌')
            }
            retryEntries.set(retryKey, {
              kind: 'reconnect',
              seat: result.seat,
              oldToken,
              ws,
            })
            scheduleTokenRotationRetry(room)
          }
          markReconnected(room, existingSeat, wasConnected)
        } else {
          state.token = token
          // 新座位 / 换令牌重入必须在下发快照前落盘
          if (!persistNow()) {
            if (sameRoomReentry && nonReconnectRollback) {
              restoreRoomRollback(nonReconnectRollback, state, ws)
              recordSecurityEvent(room, '换令牌入房落盘失败，已恢复旧令牌')
            } else {
              if (nonReconnectRollback) restoreRoomRollback(nonReconnectRollback, state, ws)
              if (previous) broadcast(previous)
              sendError(ws, '加入房间失败，请稍后重试')
              return
            }
          } else {
            clearSpectatorTrack(roomId, token)
          }
        }
        cancelRestoredCleanup(roomId)
        resumeRoomAfterRestore(room)
      }
      broadcast(room)
      return
    }
    case 'leave': {
      const room = currentRoom(state)
      if (!room) {
        state.roomId = null
        state.identityKey = null
        state.spectating = false
        state.spectatingName = ''
        state.spectatorSeatToken = null
        return
      }
      const rollback = captureRoomRollback([room], state)
      if (state.spectating) {
        leaveSpectatorConnection(room, state.token, ws)
      } else {
        leaveRoom(room, state.token)
      }
      if (!persistNow()) {
        restoreRoomRollback(rollback, state, ws)
        sendError(ws, '离开房间失败，请稍后重试')
        return
      }
      // 落盘成功后再清空房间上下文，避免离开者又收到原房间的快照或留下幽灵座位
      state.roomId = null
      state.identityKey = null
      state.spectating = false
      state.spectatingName = ''
      state.spectatorSeatToken = null
      broadcast(room)
      return
    }
    default:
      break
  }

  const room = currentRoom(state)
  if (!room) {
    sendError(ws, '请先创建或加入房间')
    return
  }

  if (state.spectating && message.type !== 'chat') {
    sendError(ws, '旁观者不能执行该操作')
    return
  }

  const actionId = message.actionId
  if (actionId && state.processedActionIds.has(actionId)) {
    sendCurrentSnapshot(ws, state, room)
    return
  }

  switch (message.type) {
    case 'chat':
      applyAction(ws, state, room, () =>
        state.spectating
          ? sendChat(
              room,
              state.spectatorSeatToken ?? state.token,
              message.text,
              state.spectatingName || '旁观',
              state.spectatorSeatToken !== null,
            )
          : sendChat(room, state.token, message.text),
        actionId,
      )
      return
    case 'rename':
      applyAction(ws, state, room, () => renameSeat(room, state.token, message.name), actionId)
      return
    case 'swap-request':
      if (applyAction(ws, state, room, () => requestSwap(room, state.token, message.targetSeat), actionId)) {
        syncRoomIdentityKeys(room)
      }
      return
    case 'swap-response':
      if (applyAction(ws, state, room, () => respondSwap(room, state.token, message.accept), actionId)) {
        syncRoomIdentityKeys(room)
      }
      return
    case 'layout':
      applyAction(ws, state, room, () => submitLayout(room, state.token, message.layout), actionId)
      return
    case 'cancel-layout':
      applyAction(ws, state, room, () => cancelLayout(room, state.token), actionId)
      return
    case 'move':
      applyAction(ws, state, room, () => roomMove(room, state.token, message.from, message.to), actionId)
      return
    case 'pass':
      applyAction(ws, state, room, () => roomPass(room, state.token, 'skip'), actionId)
      return
    case 'surrender':
      applyAction(ws, state, room, () => roomSurrender(room, state.token), actionId)
      return
    case 'draw':
      applyAction(ws, state, room, () => requestRoomDraw(room, state.token), actionId)
      return
    case 'draw-vote':
      applyAction(ws, state, room, () => voteRoomDraw(room, state.token, message.agree), actionId)
      return
    case 'replay-status':
      applyAction(ws, state, room, () => setReplayStatus(room, state.token, message.active), actionId)
      return
    case 'takeover':
      applyAction(
        ws,
        state,
        room,
        () => setTakeover(room, state.token, message.seat, message.enabled),
        actionId,
      )
      return
    case 'restart':
      applyAction(ws, state, room, () => restartRoom(room, state.token), actionId)
      return
    default:
      return
  }
}

const handleClose = (ws: WebSocket) => {
  const state = connectionState.get(ws)
  if (state) {
    // 连接关闭不清身份限流窗口，同一身份重连仍受滑动窗口约束；仅清理日志节流记录
    rateLoggedAt.delete(state.anonymousKey)
    if (state.identityKey) rateLoggedAt.delete(state.identityKey)
  }
  if (shuttingDown || !state?.roomId) return
  const room = rooms.get(state.roomId)
  if (!room) return
  if (state.spectating) {
    // 同一旁观令牌可能有多条连接共用：全部断开才标记离线
    if (untrackSpectator(room.id, state.token, ws)) markSpectatorConnected(room, state.token, false)
  } else {
    markConnected(room, state.token, false)
  }
  ensureHost(room)
  broadcast(room)
}

const handleConnection = (ws: WebSocket, request?: IncomingMessage) => {
  const connectionId = randomUUID()
  const remoteAddress = request?.socket?.remoteAddress
  connectionState.set(ws, {
    roomId: null,
    token: '',
    spectating: false,
    spectatingName: '',
    identityKey: null,
    spectatorSeatToken: null,
    anonymousKey: `conn:${connectionId}`,
    ipKey: `ip:${remoteAddress || connectionId}`,
    isAlive: true,
    processedActionIds: new Set(),
  })
  ws.on('pong', () => {
    const state = connectionState.get(ws)
    if (state) state.isAlive = true
  })
  ws.on('message', (raw) => {
    const state = connectionState.get(ws)
    if (!state) return
    const message = parseClientMessage(raw.toString())
    if (!message) {
      sendError(ws, '消息格式或字段错误')
      return
    }
    try {
      dispatch(ws, state, message)
    } catch (error) {
      // 不记录原始消息、令牌、布局或聊天内容，避免敏感信息进入日志
      const errorName = error instanceof Error ? error.name : 'UnknownError'
      console.warn(
        `[junqi] 消息处理失败：type=${message.type} room=${state.roomId ?? '-'} error=${errorName}`,
      )
      sendError(ws, '服务端处理失败，请重试')
    }
  })
  ws.on('close', () => handleClose(ws))
  ws.on('error', (error) => {
    console.warn(`[junqi] WebSocket 连接异常：${error.message}`)
    handleClose(ws)
  })
}

const startHeartbeat = (intervalMs: number) => {
  if (heartbeatTimer) clearInterval(heartbeatTimer)
  heartbeatTimer = setInterval(() => {
    if (shuttingDown || !wss) return
    for (const client of wss.clients) {
      const state = connectionState.get(client)
      if (!state?.isAlive) {
        client.terminate()
        continue
      }
      state.isAlive = false
      try {
        client.ping()
      } catch {
        client.terminate()
      }
    }
  }, Math.max(20, intervalMs))
  heartbeatTimer.unref?.()
}

export interface JunqiServerOptions {
  heartbeatIntervalMs?: number
}

export const attachJunqiServer = (
  httpServer: HttpServer | Http2SecureServer,
  options: JunqiServerOptions = {},
) => {
  shuttingDown = false
  restorePersistedState()
  if (!wss) {
    wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD_BYTES })
    wss.on('connection', handleConnection)
  }
  const server = httpServer as unknown as HttpServer & { __junqiWsAttached?: boolean }
  if (server.__junqiWsAttached) return
  server.__junqiWsAttached = true
  startHeartbeat(options.heartbeatIntervalMs ?? DEFAULT_WS_HEARTBEAT_INTERVAL_MS)
  // Vite 关闭 / 重启时刷盘并释放 SQLite 句柄，供下次启动恢复，也便于测试清理临时目录
  server.on('close', closePersistence)
  if (!shutdownHooked) {
    shutdownHooked = true
    process.once('exit', closePersistence)
  }
  server.on('upgrade', (request, socket, head) => {
    let pathname = ''
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname
    } catch {
      pathname = request.url ?? ''
    }
    if (pathname !== '/ws') return
    const socketServer = wss
    if (shuttingDown || !socketServer) {
      socket.destroy()
      return
    }
    socketServer.handleUpgrade(request, socket, head, (client) => {
      socketServer.emit('connection', client, request)
    })
  })
}
