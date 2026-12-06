import type { Server as HttpServer } from 'node:http'
import type { Http2SecureServer } from 'node:http2'
import { WebSocket, WebSocketServer } from 'ws'
import { RULES_VERSION, type ClientMessage, type ErrorMessage } from '../src/net/protocol.ts'
import {
  buildSnapshot,
  cancelLayout,
  createRoom,
  ensureHost,
  joinRoom,
  joinSpectator,
  leaveRoom,
  markConnected,
  markSpectatorConnected,
  removeSpectator,
  renameSeat,
  requestRoomDraw,
  requestSwap,
  respondSwap,
  restartRoom,
  roomMove,
  roomPass,
  roomSurrender,
  seatOfToken,
  sendChat,
  setReplayStatus,
  submitLayout,
  summarizeRoom,
  timeoutRoom,
  voteRoomDraw,
  type JunqiRoom,
} from './room.ts'

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_CLEANUP_MS = 60_000

interface ConnState {
  roomId: string | null
  token: string
  spectating: boolean
}

const rooms = new Map<string, JunqiRoom>()
const turnTimers = new Map<string, ReturnType<typeof setTimeout>>()
const cleanupTimers = new Map<string, ReturnType<typeof setTimeout>>()
const connectionState = new WeakMap<WebSocket, ConnState>()
let wss: WebSocketServer | null = null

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

const scheduleTurnTimer = (room: JunqiRoom) => {
  const existing = turnTimers.get(room.id)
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

const scheduleRoomCleanup = (room: JunqiRoom) => {
  const existing = cleanupTimers.get(room.id)
  if (existing) clearTimeout(existing)
  cleanupTimers.delete(room.id)
  if (roomSockets(room.id).length > 0) return
  const timer = setTimeout(() => {
    cleanupTimers.delete(room.id)
    if (roomSockets(room.id).length > 0) return
    rooms.delete(room.id)
    const turnTimer = turnTimers.get(room.id)
    if (turnTimer) clearTimeout(turnTimer)
    turnTimers.delete(room.id)
  }, ROOM_CLEANUP_MS)
  timer.unref?.()
  cleanupTimers.set(room.id, timer)
}

export const broadcast = (room: JunqiRoom) => {
  for (const client of roomSockets(room.id)) {
    const state = connectionState.get(client)
    if (!state) continue
    if (state.spectating) {
      sendJson(client, buildSnapshot(room, null))
      continue
    }
    const seat = seatOfToken(room, state.token)
    if (seat === null) continue
    sendJson(client, buildSnapshot(room, seat))
  }
  scheduleTurnTimer(room)
  scheduleRoomCleanup(room)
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
        state.token = token
        state.spectating = false
        markConnected(room, token, true)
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
  if (!wss) {
    wss = new WebSocketServer({ noServer: true })
    wss.on('connection', handleConnection)
  }
  const server = httpServer as unknown as HttpServer & { __junqiWsAttached?: boolean }
  if (server.__junqiWsAttached) return
  server.__junqiWsAttached = true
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
