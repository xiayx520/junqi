import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RULES_VERSION, type Snapshot } from './protocol'
import {
  connect,
  currentConnectionEpoch,
  leaveRoom,
  reconnect,
  rememberRoom,
  send,
  setNetHandlers,
} from './client'

class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 3
  static instances: FakeWebSocket[] = []

  readonly sent: string[] = []
  readyState = FakeWebSocket.CONNECTING
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(_url: string) {
    FakeWebSocket.instances.push(this)
  }

  open() {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.()
  }

  message(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }

  send(data: string) {
    if (this.readyState !== FakeWebSocket.OPEN) throw new Error('socket is not open')
    this.sent.push(data)
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.()
  }
}

const snapshot = (roomId = 'ABCD'): Snapshot => ({
  type: 'snapshot',
  version: RULES_VERSION,
  roomId,
  you: 0,
  host: 0,
  status: 'play',
  visibility: 'open',
  seats: [],
  spectators: [],
  layouts: { 0: {}, 1: {}, 2: {}, 3: {} },
  confirmed: { 0: true, 1: true, 2: true, 3: true },
  game: null,
  timeline: null,
  duel: false,
  swapRequest: null,
  strikes: { 0: 0, 1: 0, 2: 0, 3: 0 },
  deadline: null,
  drawRequester: null,
  drawVotes: { 0: null, 1: null, 2: null, 3: null },
  drawDeadline: null,
  restartVotes: { 0: false, 1: false, 2: false, 3: false },
  takeover: { 0: false, 1: false, 2: false, 3: false },
  yourToken: null,
  chat: [],
  logs: [],
  replayEvents: [],
  scores: null,
  scoreNote: null,
})

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
  vi.stubGlobal('window', {
    location: { protocol: 'http:', host: 'localhost' },
    setTimeout: vi.fn(() => 1),
    clearTimeout: vi.fn(),
  })
  vi.stubGlobal('WebSocket', FakeWebSocket)
  FakeWebSocket.instances = []
  leaveRoom(false)
})

afterEach(() => {
  leaveRoom(false)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('S6 连接代次校验：旧 socket 已入队消息必须丢弃', () => {
  it('leaveRoom 后旧 socket 派发的快照不再投递给 handlers', () => {
    const onSnapshot = vi.fn()
    setNetHandlers({ onSnapshot, onError: vi.fn(), onStatus: vi.fn(), onRoomList: vi.fn() })
    rememberRoom('ABCD', '玩家')
    connect()
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    const epoch = currentConnectionEpoch()

    leaveRoom(false)
    expect(currentConnectionEpoch()).toBeGreaterThan(epoch)
    ws.message(snapshot('ABCD'))
    expect(onSnapshot).not.toHaveBeenCalled()
  })

  it('reconnect / detachRoom 后旧 socket 快照丢弃，新 socket 快照携带新代次', () => {
    const onSnapshot = vi.fn()
    setNetHandlers({ onSnapshot, onError: vi.fn(), onStatus: vi.fn(), onRoomList: vi.fn() })
    rememberRoom('ABCD', '玩家')
    connect()
    const old = FakeWebSocket.instances[0]!
    old.open()
    old.message(snapshot('ABCD'))
    expect(onSnapshot).toHaveBeenCalledTimes(1)
    const oldEpoch = onSnapshot.mock.calls[0]![1] as number

    reconnect()
    const fresh = FakeWebSocket.instances[1]!
    fresh.open()
    const before = onSnapshot.mock.calls.length
    old.message(snapshot('ABCD'))
    expect(onSnapshot).toHaveBeenCalledTimes(before)
    fresh.message(snapshot('ABCD'))
    expect(onSnapshot).toHaveBeenCalledTimes(before + 1)
    expect(onSnapshot.mock.calls[before]![1]).toBeGreaterThan(oldEpoch)
  })

  it('主动发送大厅请求恢复后，当前连接消息正常投递', () => {
    const onSnapshot = vi.fn()
    setNetHandlers({ onSnapshot, onError: vi.fn(), onStatus: vi.fn(), onRoomList: vi.fn() })
    send({ type: 'rooms' })
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    ws.message(snapshot('ABCD'))
    expect(onSnapshot).toHaveBeenCalledTimes(1)
  })
})
