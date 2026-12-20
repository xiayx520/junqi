import type { Server as HttpServer } from 'node:http'
import type { Http2SecureServer } from 'node:http2'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { WebSocket, WebSocketServer } from 'ws'
import { RULES_VERSION, type ClientMessage, type ErrorMessage } from '../src/net/protocol.ts'
import {
  buildSnapshot,
  cancelLayout,
  createRoom,
  ensureHost,
  exportRatings,
  importRatings,
  joinRoom,
  joinSpectator,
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
  rotateRoomTokens,
  rotateSeatToken,
  roomMove,
  roomPass,
  roomSurrender,
  runTakeoverMove,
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

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_CLEANUP_MS = 60_000
// 部署环境网关约 30 秒无流量会断开空闲 WebSocket，定时发送心跳维持长连接
const WS_HEARTBEAT_MS = 15_000
// 服务重启后给房间更长的恢复时间，避免玩家还没打开页面就被清理
const RESTORED_ROOM_GRACE_MS = 10 * 60_000
// 掉线玩家开启 AI 代管后，稍微停顿再代走，避免瞬间连续行动
const TAKEOVER_DELAY_MS = 1200

interface ConnState {
  roomId: string | null
  token: string
  spectating: boolean
}

const rooms = new Map<string, JunqiRoom>()
const turnTimers = new Map<string, ReturnType<typeof setTimeout>>()
const takeoverTimers = new Map<string, ReturnType<typeof setTimeout>>()
const takeoverKeys = new Map<string, string>()
const cleanupTimers = new Map<string, ReturnType<typeof setTimeout>>()
const restoredCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>()
const connectionState = new WeakMap<WebSocket, ConnState>()
const actionLimiter = new SlidingWindowLimiter(12, 1000)
const rateLoggedAt = new Map<string, number>()
let wss: WebSocketServer | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let persistence: Persistence | null = null
let stateRestored = false
let shutdownHooked = false

// 部署环境的应用目录只读，持久化文件必须写入临时目录（TMPDIR / os.tmpdir）
const resolvePersistenceDir = (): string => {
  const configured = process.env.JUNQI_DATA_DIR?.trim()
  if (configured) return resolve(configured)
  return join(tmpdir(), 'junqi-data')
}

const getPersistence = (): Persistence => {
  if (!persistence) {
    persistence = new Persistence(resolvePersistenceDir())
  }
  return persistence
}

const buildPersistedState = (): PersistedState => ({
  schemaVersion: PERSIST_SCHEMA_VERSION,
  rulesVersion: RULES_VERSION,
  rooms: Array.from(rooms.values()),
  ratings: exportRatings(),
})

const persistSoon = () => getPersistence().scheduleSave(buildPersistedState)
const persistNow = () => getPersistence().saveNow(buildPersistedState)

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
  if (!rooms.has(roomId)) return
  rooms.delete(roomId)
  const timerStores = [turnTimers, takeoverTimers, cleanupTimers, restoredCleanupTimers]
  timerStores.forEach((store) => {
    const timer = store.get(roomId)
    if (timer) clearTimeout(timer)
    store.delete(roomId)
  })
  takeoverKeys.delete(roomId)
  persistNow()
}

const scheduleRoomCleanup = (room: JunqiRoom) => {
  const existing = cleanupTimers.get(room.id)
  if (existing) clearTimeout(existing)
  cleanupTimers.delete(room.id)
  if (roomSockets(room.id).length > 0) return
  const timer = setTimeout(() => {
    cleanupTimers.delete(room.id)
    if (roomSockets(room.id).length > 0) return
    deleteRoom(room.id)
  }, ROOM_CLEANUP_MS)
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
  if (stateRestored) return
  stateRestored = true
  const loaded = getPersistence().load()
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
    if (rooms.has(room.id)) return
    if (!normalizeRestoredRoom(room)) return
    rooms.set(room.id, room)
    scheduleRestoredCleanup(room)
    restored += 1
  })
  if (restored > 0) console.log(`[junqi] 已恢复 ${restored} 个联机房间`)
}

const scheduleTakeoverTimer = (room: JunqiRoom) => {
  const seat = takeoverSeatOf(room)
  const key = seat === null ? '' : `${seat}:${room.game?.moveCount ?? 0}`
  const existing = takeoverTimers.get(room.id)
  const existingKey = takeoverKeys.get(room.id)
  if (seat === null) {
    if (existing) clearTimeout(existing)
    takeoverTimers.delete(room.id)
    takeoverKeys.delete(room.id)
    return
  }
  // 同一座位同一回合已经安排过代走时不重复刷新，避免聊天广播不断推迟 AI
  if (existing && existingKey === key) return
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    takeoverTimers.delete(room.id)
    takeoverKeys.delete(room.id)
    if (!rooms.has(room.id)) return
    const moved = runTakeoverMove(room)
    if (moved) broadcast(room)
  }, TAKEOVER_DELAY_MS)
  timer.unref?.()
  takeoverTimers.set(room.id, timer)
  takeoverKeys.set(room.id, key)
}

// 对局开始时轮换令牌：先同步所有在线连接，再广播新令牌
const applyPendingTokenRotation = (room: JunqiRoom) => {
  if (!room.pendingTokenRotation) return
  const activeTokens = new Set<string>()
  for (const client of roomSockets(room.id)) {
    const state = connectionState.get(client)
    if (state && !state.spectating) activeTokens.add(state.token)
  }
  const rotation = rotateRoomTokens(room, activeTokens)
  room.pendingTokenRotation = false
  // 新令牌必须在下发快照前落盘，避免重启后客户端持有一份服务端不认识的令牌
  persistNow()
  for (const client of roomSockets(room.id)) {
    const state = connectionState.get(client)
    if (!state) continue
    const next = rotation.get(state.token)
    if (next) state.token = next
  }
}

export const broadcast = (room: JunqiRoom) => {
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
  room: JunqiRoom,
  run: () => string | null,
) => {
  const error = run()
  if (error) {
    sendError(ws, error)
    return
  }
  broadcast(room)
}

const dispatch = (ws: WebSocket, state: ConnState, message: ClientMessage) => {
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
          if (state.spectating) removeSpectator(previous, state.token)
          else leaveRoom(previous, state.token)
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
      if (state.roomId && state.roomId !== roomId) {
        const previous = currentRoom(state)
        state.roomId = null
        if (previous) {
          if (state.spectating) removeSpectator(previous, state.token)
          else leaveRoom(previous, state.token)
          broadcast(previous)
        }
      }
      const asSpectator = Boolean(message.spectate) && seatOfToken(room, token) === null
      const existingSeat = asSpectator ? null : seatOfToken(room, token)
      const playerName = sanitizeName(message.name, asSpectator ? '旁观者' : '玩家')
      if (asSpectator) {
        const result = joinSpectator(room, token, playerName)
        if (!result.ok) {
          sendError(ws, result.error)
          return
        }
        state.roomId = roomId
        state.token = token
        state.spectating = true
      } else {
        const result = joinRoom(room, token, playerName)
        if (!result.ok) {
          sendError(ws, result.error)
          return
        }
        state.roomId = roomId
        state.spectating = false
        if (existingSeat !== null) {
          // 重连后轮换令牌，旧令牌立即失效
          state.token = rotateSeatToken(room, existingSeat)
          markReconnected(room, existingSeat)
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
        if (state.spectating) removeSpectator(room, state.token)
        else leaveRoom(room, state.token)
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

  // 按令牌限流：短时间大量走子 / 聊天请求直接拒绝
  if (!actionLimiter.allow(state.token)) {
    const now = Date.now()
    if (now - (rateLoggedAt.get(state.token) ?? 0) > 5000) {
      rateLoggedAt.set(state.token, now)
      const seat = seatOfToken(room, state.token)
      const who = seat !== null ? (room.seats[seat]?.name ?? '玩家') : '旁观者'
      recordSecurityEvent(room, `${who} 操作过于频繁，已拒绝请求`)
    }
    sendError(ws, '操作过于频繁，请稍后再试')
    return
  }

  switch (message.type) {
    case 'chat':
      applyAction(ws, room, () => sendChat(room, state.token, message.text))
      return
    case 'rename':
      applyAction(ws, room, () => renameSeat(room, state.token, message.name))
      return
    case 'swap-request':
      applyAction(ws, room, () => requestSwap(room, state.token, message.targetSeat))
      return
    case 'swap-response':
      applyAction(ws, room, () => respondSwap(room, state.token, message.accept))
      return
    case 'layout':
      applyAction(ws, room, () => submitLayout(room, state.token, message.layout))
      return
    case 'cancel-layout':
      applyAction(ws, room, () => cancelLayout(room, state.token))
      return
    case 'move':
      applyAction(ws, room, () => roomMove(room, state.token, message.from, message.to))
      return
    case 'pass':
      applyAction(ws, room, () => roomPass(room, state.token, 'skip'))
      return
    case 'surrender':
      applyAction(ws, room, () => roomSurrender(room, state.token))
      return
    case 'draw':
      applyAction(ws, room, () => requestRoomDraw(room, state.token))
      return
    case 'draw-vote':
      applyAction(ws, room, () => voteRoomDraw(room, state.token, message.agree))
      return
    case 'replay-status':
      applyAction(ws, room, () => setReplayStatus(room, state.token, message.active))
      return
    case 'takeover':
      applyAction(ws, room, () =>
        setTakeover(room, state.token, message.seat, message.enabled),
      )
      return
    case 'restart':
      applyAction(ws, room, () => restartRoom(room, state.token))
      return
    default:
      return
  }
}

const handleClose = (ws: WebSocket) => {
  const state = connectionState.get(ws)
  if (!state?.roomId) return
  const room = rooms.get(state.roomId)
  if (!room) return
  if (state.spectating) markSpectatorConnected(room, state.token, false)
  else markConnected(room, state.token, false)
  ensureHost(room)
  broadcast(room)
}

const handleConnection = (ws: WebSocket) => {
  connectionState.set(ws, { roomId: null, token: '', spectating: false })
  ws.on('message', (raw) => {
    const state = connectionState.get(ws)
    if (!state) return
    let message: ClientMessage
    try {
      message = JSON.parse(raw.toString()) as ClientMessage
    } catch {
      sendError(ws, '消息格式错误')
      return
    }
    try {
      dispatch(ws, state, message)
    } catch {
      sendError(ws, '服务端处理失败，请重试')
    }
  })
  ws.on('close', () => handleClose(ws))
  ws.on('error', () => handleClose(ws))
}

export const attachJunqiServer = (httpServer: HttpServer | Http2SecureServer) => {
  restorePersistedState()
  if (!wss) {
    wss = new WebSocketServer({ noServer: true })
    wss.on('connection', handleConnection)
  }
  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      const heartbeat = JSON.stringify({ type: 'heartbeat' })
      wss?.clients.forEach((client) => {
        if (client.readyState !== WebSocket.OPEN) return
        client.ping()
        // 网关不转发控制帧时，额外发送应用层数据帧维持到浏览器的连接活跃
        client.send(heartbeat)
      })
    }, WS_HEARTBEAT_MS)
    heartbeatTimer.unref()
  }
  const server = httpServer as unknown as HttpServer & { __junqiWsAttached?: boolean }
  if (server.__junqiWsAttached) return
  server.__junqiWsAttached = true
  // Vite 重启开发服务器时先刷盘，再让新进程 / 新模块从 SQLite 恢复
  server.on('close', () => {
    persistence?.flush()
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
  })
  if (!shutdownHooked) {
    shutdownHooked = true
    process.once('exit', () => persistence?.flush())
  }
  server.on('upgrade', (request, socket, head) => {
    let pathname = ''
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname
    } catch {
      pathname = request.url ?? ''
    }
    if (pathname !== '/ws') return
    wss?.handleUpgrade(request, socket, head, (client) => {
      wss?.emit('connection', client, request)
    })
  })
}
