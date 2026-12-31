import type { Server as HttpServer } from 'node:http'
import type { Http2SecureServer } from 'node:http2'
import { randomUUID } from 'node:crypto'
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
  // 未入座消息也按独立连接限流，避免所有匿名连接共用一个空令牌
  limitKey: string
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
// 同一旁观令牌可能被多个标签页共用：按令牌记录活跃连接，全部断开才标记离线
const spectatorConnections = new Map<string, Set<WebSocket>>()
let aiWorkerPool: AiWorkerPool | null = null
const cleanupTimers = new Map<string, ReturnType<typeof setTimeout>>()
const restoredCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>()
const tokenRotationRetryTimers = new Map<string, ReturnType<typeof setTimeout>>()
const tokenRotationRetryRooms = new Set<string>()
const connectionState = new WeakMap<WebSocket, ConnState>()
const actionLimiter = new SlidingWindowLimiter(12, 1000)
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

const trackSpectator = (token: string, ws: WebSocket) => {
  let set = spectatorConnections.get(token)
  if (!set) {
    set = new Set<WebSocket>()
    spectatorConnections.set(token, set)
  }
  set.add(ws)
}

// 返回是否已无活跃连接（true 可标记离线）；仍有其他连接时保留在线状态。
const untrackSpectator = (token: string, ws: WebSocket): boolean => {
  const set = spectatorConnections.get(token)
  if (!set) return true
  set.delete(ws)
  if (set.size === 0) {
    spectatorConnections.delete(token)
    return true
  }
  return false
}

const clearSpectatorTrack = (token: string) => {
  spectatorConnections.delete(token)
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
  tokenRotationRetryRooms.clear()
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
  rateLoggedAt.clear()
}

const sanitizeName = (name: unknown, fallback: string): string => {
  const text = typeof name === 'string' ? name.trim().slice(0, 8) : ''
  return text || fallback
}

const sanitizeToken = (token: unknown): string =>
  typeof token === 'string' ? token.slice(0, 64) : ''

const generateRoomId = (): string => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let id = ''
    for (let i = 0; i < 4; i += 1) {
      id += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)]
    }
    if (!rooms.has(id)) return id
  }
  return `R${Date.now().toString(36).slice(-4).toUpperCase()}`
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
  for (const spectator of room.spectators) clearSpectatorTrack(spectator.token)
  rooms.delete(roomId)
  const timerStores = [turnTimers, takeoverTimers, cleanupTimers, restoredCleanupTimers]
  timerStores.forEach((store) => {
    const timer = store.get(roomId)
    if (timer) clearTimeout(timer)
    store.delete(roomId)
  })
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

// 对局开始时轮换令牌：先同步所有在线连接，再广播新令牌；落盘失败时回滚，不下发未落盘凭证
const applyPendingTokenRotation = (room: JunqiRoom) => {
  if (!room.pendingTokenRotation) return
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
    if (!tokenRotationRetryRooms.has(room.id)) {
      recordSecurityEvent(room, '令牌轮换落盘失败，已恢复旧令牌')
      tokenRotationRetryRooms.add(room.id)
    }
    scheduleTokenRotationRetry(room)
    return
  }
  tokenRotationRetryRooms.delete(room.id)
  for (const client of roomSockets(room.id)) {
    const state = connectionState.get(client)
    if (!state) continue
    const next = rotation.get(state.token)
    if (next) state.token = next
  }
}

// 落盘恢复后自动补做一次令牌轮换，避免安全加固因瞬时落盘失败永久失效
const scheduleTokenRotationRetry = (room: JunqiRoom) => {
  if (shuttingDown || tokenRotationRetryTimers.has(room.id)) return
  const timer = setTimeout(() => {
    tokenRotationRetryTimers.delete(room.id)
    if (shuttingDown) return
    const current = rooms.get(room.id)
    if (!current || current !== room) {
      tokenRotationRetryRooms.delete(room.id)
      return
    }
    if (room.status !== 'play' || room.game?.winner != null) {
      tokenRotationRetryRooms.delete(room.id)
      return
    }
    room.pendingTokenRotation = true
    broadcast(room)
  }, TOKEN_ROTATION_RETRY_MS)
  timer.unref?.()
  tokenRotationRetryTimers.set(room.id, timer)
}

export const broadcast = (room: JunqiRoom) => {
  if (shuttingDown) return
  applyPendingTokenRotation(room)
  for (const client of roomSockets(room.id)) {
    const state = connectionState.get(client)
    if (!state) continue
    if (state.spectating) {
      sendJson(client, buildSnapshot(room, null, state.token))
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
) => {
  const error = run()
  if (error) {
    sendError(ws, error)
    return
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
}

const sendCurrentSnapshot = (ws: WebSocket, state: ConnState, room: JunqiRoom) => {
  if (state.spectating) {
    sendJson(ws, buildSnapshot(room, null, state.token))
    return
  }
  const seat = seatOfToken(room, state.token)
  if (seat !== null) sendJson(ws, buildSnapshot(room, seat, state.token))
}

const dispatch = (ws: WebSocket, state: ConnState, message: ClientMessage) => {
  // 限流键使用连接级稳定身份：座位令牌可轮换，不能作为窗口键，否则换令牌即绕过限流
  const rateKey = state.limitKey
  if (!actionLimiter.allow(rateKey)) {
    const room = currentRoom(state)
    const now = Date.now()
    if (room && now - (rateLoggedAt.get(rateKey) ?? 0) > 5000) {
      rateLoggedAt.set(rateKey, now)
      const seat = seatOfToken(room, state.token)
      const who = seat !== null ? (room.seats[seat]?.name ?? '玩家') : '旁观者'
      recordSecurityEvent(room, `${who} 操作过于频繁，已拒绝请求`)
    }
    sendError(ws, '操作过于频繁，请稍后再试')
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
      if (state.roomId) {
        const previous = currentRoom(state)
        state.roomId = null
        if (previous) {
          if (state.spectating) {
            removeSpectator(previous, state.token)
            clearSpectatorTrack(state.token)
          } else {
            leaveRoom(previous, state.token)
          }
          broadcast(previous)
        }
      }
      state.spectating = false
      const roomId = generateRoomId()
      const room = createRoom(
        roomId,
        token || `guest-${Date.now().toString(36)}`,
        sanitizeName(message.name, '房主'),
        message.visibility,
      )
      rooms.set(roomId, room)
      state.roomId = roomId
      state.token = room.seats[0]?.token ?? ''
      persistNow()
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
      const asSpectator = Boolean(message.spectate) && seatOfToken(room, token) === null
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
      // 先校验并完成目标房间的加入，失败时保持原房间与进行中的对局不受影响
      if (asSpectator) {
        const result = joinSpectator(room, token, playerName)
        if (!result.ok) {
          sendError(ws, result.error)
          return
        }
        // 同房旁观重连（同令牌）保留原身份；换令牌或切换身份时释放旧旁观槽位
        const keepIdentity = previous !== null && previous.id === roomId && previousSpectating && existingSpectator
        if (previous && !keepIdentity) {
          state.roomId = null
          if (previousSpectating) {
            removeSpectator(previous, state.token)
            clearSpectatorTrack(state.token)
          } else {
            leaveRoom(previous, state.token)
          }
          broadcast(previous)
        }
        state.roomId = roomId
        state.token = token
        state.spectating = true
        trackSpectator(token, ws)
        persistNow()
      } else {
        const result = joinRoom(room, token, playerName, sameRoomPreviousSeat)
        if (!result.ok) {
          sendError(ws, result.error)
          return
        }
        const reconnecting = existingSeat !== null
        const keepIdentity = previous !== null && previous.id === roomId && !previousSpectating && reconnecting
        if (previous && !keepIdentity) {
          state.roomId = null
          if (previousSpectating) {
            removeSpectator(previous, state.token)
            clearSpectatorTrack(state.token)
          } else {
            leaveRoom(previous, state.token)
          }
          broadcast(previous)
        }
        state.roomId = roomId
        state.spectating = false
        if (reconnecting) {
          // 重连后轮换令牌，旧令牌立即失效；同时通知本房间仍持有旧令牌的其他连接（如旧标签页）
          const oldToken = room.seats[existingSeat]?.token ?? token
          state.token = rotateSeatToken(room, existingSeat)
          for (const client of roomSockets(room.id)) {
            if (client === ws) continue
            const other = connectionState.get(client)
            if (!other || other.roomId !== room.id || other.token !== oldToken) continue
            other.roomId = null
            other.spectating = false
            sendJson(client, {
              type: 'error',
              code: 'session-replaced',
              message: '你的座位已在其他标签页登录，当前连接已退出房间',
            })
          }
          markReconnected(room, existingSeat, wasConnected)
        } else {
          state.token = token
        }
        cancelRestoredCleanup(roomId)
        resumeRoomAfterRestore(room)
        // 新令牌 / 新座位必须在下发快照前落盘
        persistNow()
      }
      broadcast(room)
      return
    }
    case 'leave': {
      const room = currentRoom(state)
      // 先清空房间上下文，避免离开者又收到原房间的快照
      state.roomId = null
      if (room) {
        if (state.spectating) {
          removeSpectator(room, state.token)
          clearSpectatorTrack(state.token)
        } else {
          leaveRoom(room, state.token)
        }
        broadcast(room)
        persistNow()
      }
      state.spectating = false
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

  const actionId = message.actionId
  if (actionId && state.processedActionIds.has(actionId)) {
    sendCurrentSnapshot(ws, state, room)
    return
  }

  switch (message.type) {
    case 'chat':
      applyAction(ws, state, room, () => sendChat(room, state.token, message.text), actionId)
      return
    case 'rename':
      applyAction(ws, state, room, () => renameSeat(room, state.token, message.name), actionId)
      return
    case 'swap-request':
      applyAction(ws, state, room, () => requestSwap(room, state.token, message.targetSeat), actionId)
      return
    case 'swap-response':
      applyAction(ws, state, room, () => respondSwap(room, state.token, message.accept), actionId)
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
    // 匿名连接使用随机 limitKey；连接结束后不再需要其限流窗口与日志节流记录
    actionLimiter.reset(state.limitKey)
    rateLoggedAt.delete(state.limitKey)
  }
  if (shuttingDown || !state?.roomId) return
  const room = rooms.get(state.roomId)
  if (!room) return
  if (state.spectating) {
    // 同一旁观令牌可能有多条连接共用：全部断开才标记离线
    if (untrackSpectator(state.token, ws)) markSpectatorConnected(room, state.token, false)
  } else {
    markConnected(room, state.token, false)
  }
  ensureHost(room)
  broadcast(room)
}

const handleConnection = (ws: WebSocket) => {
  connectionState.set(ws, {
    roomId: null,
    token: '',
    spectating: false,
    limitKey: randomUUID(),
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
