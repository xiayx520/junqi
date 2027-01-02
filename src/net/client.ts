import {
  RULES_VERSION,
  type ClientMessage,
  type RoomSummary,
  type ServerMessage,
  type Snapshot,
} from './protocol'
import { MAX_PLAYER_NAME_LENGTH, truncateGrapheme } from '../lib/text'

export type NetStatus = 'idle' | 'connecting' | 'open' | 'closed'

interface NetHandlers {
  onSnapshot: (snapshot: Snapshot, connectionEpoch: number) => void
  onError: (message: string, code?: string) => void
  onStatus: (status: NetStatus) => void
  onRoomList: (rooms: RoomSummary[]) => void
}

const TOKEN_KEY = 'junqi.online.token'
const ROOM_KEY = 'junqi.online.room'
const NAME_KEY = 'junqi.online.name'

let handlers: NetHandlers | null = null
let socket: WebSocket | null = null
let status: NetStatus = 'idle'
let queue: ClientMessage[] = []
let reconnectTimer: number | undefined
let retryCount = 0
let shouldReconnect = false
let awaitingSnapshot = false
let currentRoom: { roomId: string; name: string; spectate: boolean } | null = null
// 连接代次：每次新建 / 关闭 / 重连连接都递增；旧 socket 已入队的消息必须丢弃
let connectionEpoch = 0
export const currentConnectionEpoch = (): number => connectionEpoch

// 恢复房间后只补发不依赖旧回合的消息；走子、布阵、投票等以最新快照为准重新操作
const RESUMABLE_AFTER_RECONNECT = new Set<ClientMessage['type']>(['chat', 'rooms', 'rename'])
const ACTION_ID_TYPES = new Set<ClientMessage['type']>([
  'swap-request',
  'swap-response',
  'layout',
  'cancel-layout',
  'move',
  'pass',
  'surrender',
  'draw',
  'draw-vote',
  'takeover',
  'restart',
])

const withActionId = (message: ClientMessage): ClientMessage => {
  if (message.actionId || !ACTION_ID_TYPES.has(message.type)) return message
  const actionId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return { ...message, actionId }
}

const setStatus = (next: NetStatus) => {
  if (status === next) return
  status = next
  handlers?.onStatus(next)
}

export const getToken = (): string => {
  try {
    const saved = localStorage.getItem(TOKEN_KEY)
    if (saved) return saved
    const random =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    localStorage.setItem(TOKEN_KEY, random)
    return random
  } catch {
    return `tmp-${Date.now().toString(36)}`
  }
}

export const setToken = (token: string) => {
  const next = token.trim()
  if (!next) return
  try {
    if (localStorage.getItem(TOKEN_KEY) !== next) localStorage.setItem(TOKEN_KEY, next)
  } catch {
    // 忽略隐私模式下的存储失败
  }
}

// 每位玩家使用独立的联机昵称：默认根据座位令牌生成，避免所有人都是「青衫客」
export const getOnlineName = (): string => {
  try {
    const saved = localStorage.getItem(NAME_KEY)
    if (saved) return saved
    const suffix = getToken().replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()
    const name = `棋友${suffix || Math.floor(Math.random() * 9000 + 1000)}`
    localStorage.setItem(NAME_KEY, name)
    return name
  } catch {
    return `棋友${Math.floor(Math.random() * 9000 + 1000)}`
  }
}

export const setOnlineName = (name: string) => {
  const trimmed = truncateGrapheme(name.trim(), MAX_PLAYER_NAME_LENGTH)
  if (!trimmed) return
  try {
    localStorage.setItem(NAME_KEY, trimmed)
  } catch {
    // 忽略存储失败
  }
}

const flush = (afterReconnect = false) => {
  if (awaitingSnapshot || !socket || socket.readyState !== WebSocket.OPEN) return
  const pending = queue
  queue = []
  for (const message of pending) {
    if (afterReconnect && !RESUMABLE_AFTER_RECONNECT.has(message.type)) continue
    socket.send(JSON.stringify(message))
  }
}

const scheduleReconnect = () => {
  if (!shouldReconnect || reconnectTimer !== undefined) return
  if (retryCount >= 6) {
    setStatus('closed')
    return
  }
  const baseDelay = Math.min(1000 * 2 ** retryCount, 10_000)
  const delay = Math.round(baseDelay * (0.75 + Math.random() * 0.5))
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = undefined
    retryCount += 1
    connect()
  }, delay)
}

const handleMessage = (raw: string, expectedSocket: WebSocket, epoch: number) => {
  // 断线、重连或退出房间后，旧 socket 上已排队的消息不再投递给 store
  if (socket !== expectedSocket || epoch !== connectionEpoch) return
  let message: ServerMessage
  try {
    message = JSON.parse(raw) as ServerMessage
  } catch {
    handlers?.onError('收到无法解析的服务端消息')
    return
  }
  if (message.type === 'snapshot') {
    handlers?.onSnapshot(message, epoch)
    if (awaitingSnapshot) {
      awaitingSnapshot = false
      flush(true)
    }
    return
  }
  if (message.type === 'room-list') {
    handlers?.onRoomList(message.rooms)
    return
  }
  if (message.type === 'error') {
    // 恢复入房期间只会先收到 join 的结果；失败后不能继续发送旧房间队列
    if (awaitingSnapshot) {
      awaitingSnapshot = false
      queue = []
    }
    handlers?.onError(message.message, message.code)
  }
}

export const connect = () => {
  if (typeof window === 'undefined') return
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return
  }
  shouldReconnect = true
  setStatus('connecting')
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws'
  const next = new WebSocket(`${protocol}://${window.location.host}/ws`)
  connectionEpoch += 1
  const epoch = connectionEpoch
  socket = next

  next.onopen = () => {
    retryCount = 0
    setStatus('open')
    if (currentRoom) {
      awaitingSnapshot = true
      next.send(
        JSON.stringify({
          type: 'join',
          roomId: currentRoom.roomId,
          name: currentRoom.name,
          token: getToken(),
          version: RULES_VERSION,
          spectate: currentRoom.spectate,
        } satisfies ClientMessage),
      )
    } else {
      awaitingSnapshot = false
      flush()
    }
  }
  next.onmessage = (event) => handleMessage(String(event.data), next, epoch)
  next.onclose = () => {
    if (socket !== next) return
    socket = null
    awaitingSnapshot = false
    setStatus('closed')
    scheduleReconnect()
  }
  next.onerror = () => {
    if (socket !== next) return
    socket = null
    awaitingSnapshot = false
    next.close()
    setStatus('closed')
    scheduleReconnect()
  }
}

export const reconnect = () => {
  if (typeof window === 'undefined') return
  shouldReconnect = true
  retryCount = 0
  if (reconnectTimer !== undefined) {
    window.clearTimeout(reconnectTimer)
    reconnectTimer = undefined
  }
  const previous = socket
  socket = null
  awaitingSnapshot = false
  connectionEpoch += 1
  previous?.close()
  connect()
}

export const send = (message: ClientMessage) => {
  queue.push(withActionId(message))
  connect()
  flush()
}

export const rememberRoom = (roomId: string, name: string, spectate = false) => {
  currentRoom = { roomId, name, spectate }
  shouldReconnect = true
  try {
    localStorage.setItem(ROOM_KEY, JSON.stringify(currentRoom))
  } catch {
    // 忽略隐私模式下的存储失败
  }
}

// 切换房间前忘掉旧房间，避免连接建立后又自动 join 回旧房间
export const forgetRoom = () => {
  currentRoom = null
  try {
    localStorage.removeItem(ROOM_KEY)
  } catch {
    // 忽略存储失败
  }
}

const teardownConnection = (notifyServer: boolean) => {
  shouldReconnect = false
  retryCount = 0
  if (reconnectTimer !== undefined) {
    window.clearTimeout(reconnectTimer)
    reconnectTimer = undefined
  }
  if (notifyServer && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'leave' } satisfies ClientMessage))
  }
  queue = []
  awaitingSnapshot = false
  currentRoom = null
  const closing = socket
  socket = null
  connectionEpoch += 1
  closing?.close()
  setStatus('idle')
}

export const leaveRoom = (notifyServer = true) => {
  teardownConnection(notifyServer)
  try {
    localStorage.removeItem(ROOM_KEY)
  } catch {
    // 忽略存储失败
  }
}

// 同一座位在其他标签页接管后，旧标签页只断开自身连接与内存房间上下文，
// 保留共享 localStorage 中的房间重连记录与设置，避免覆盖新标签页的联机状态。
export const detachRoom = () => {
  teardownConnection(false)
}

export const restoreSession = (enabled: boolean) => {
  if (!enabled) return
  try {
    const raw = localStorage.getItem(ROOM_KEY)
    if (!raw) return
    const saved = JSON.parse(raw) as { roomId?: string; name?: string; spectate?: boolean }
    if (!saved.roomId || !saved.name) return
    currentRoom = { roomId: saved.roomId, name: saved.name, spectate: Boolean(saved.spectate) }
    connect()
  } catch {
    // 忽略损坏的本地记录
  }
}

export const setNetHandlers = (next: NetHandlers) => {
  handlers = next
}

export const netStatus = (): NetStatus => status
