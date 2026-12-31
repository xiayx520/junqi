import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RULES_VERSION, type Snapshot } from './protocol'
import {
  connect,
  detachRoom,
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

const sentTypes = (ws: FakeWebSocket) =>
  ws.sent.map((raw) => (JSON.parse(raw) as { type: string }).type)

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
  setNetHandlers({
    onSnapshot: vi.fn(),
    onError: vi.fn(),
    onStatus: vi.fn(),
    onRoomList: vi.fn(),
  })
})

afterEach(() => {
  leaveRoom(false)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('联机重连消息顺序', () => {
  it('恢复房间时先 join，收到快照后只补发安全消息', () => {
    rememberRoom('ABCD', '玩家')
    send({ type: 'move', from: 'h0-1-0', to: 'h0-1-1' })
    send({ type: 'chat', text: '离线消息' })
    send({ type: 'rooms' })
    const ws = FakeWebSocket.instances[0]!

    ws.open()
    expect(sentTypes(ws)).toEqual(['join'])
    expect(ws.sent[0]).toContain('"roomId":"ABCD"')

    ws.message({ type: 'snapshot', roomId: 'ABCD' } as Snapshot)
    expect(sentTypes(ws)).toEqual(['join', 'chat', 'rooms'])

    // 快照恢复后的新操作不受补发限制
    send({ type: 'move', from: 'h0-1-0', to: 'h0-1-1' })
    expect(sentTypes(ws)).toEqual(['join', 'chat', 'rooms', 'move'])
  })

  it('首次入房没有旧房间上下文时保持原消息顺序', () => {
    send({
      type: 'join',
      roomId: 'ABCD',
      name: '玩家',
      token: 'token',
      version: RULES_VERSION,
    })
    send({ type: 'chat', text: '你好' })
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    expect(sentTypes(ws)).toEqual(['join', 'chat'])
  })

  it('恢复入房失败后清空旧队列，不阻塞后续大厅请求', () => {
    rememberRoom('ABCD', '玩家')
    send({ type: 'move', from: 'h0-1-0', to: 'h0-1-1' })
    send({ type: 'chat', text: '旧房间消息' })
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    ws.message({ type: 'error', message: '房间不存在或已经关闭' })
    send({ type: 'rooms' })
    expect(sentTypes(ws)).toEqual(['join', 'rooms'])
  })

  it('为行动生成 actionId，聊天与大厅请求保持无标识', () => {
    send({ type: 'move', from: 'h0-1-0', to: 'h0-1-1' })
    send({ type: 'chat', text: '你好' })
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    const move = JSON.parse(ws.sent[0]!) as { actionId?: string }
    const chat = JSON.parse(ws.sent[1]!) as { actionId?: string }
    expect(move.actionId).toEqual(expect.any(String))
    expect(move.actionId).not.toBe('')
    expect(chat.actionId).toBeUndefined()
  })

  it('detachRoom 只断开本页连接，不发送 leave 也不清除共享房间记录', () => {
    rememberRoom('ABCD', '玩家')
    connect()
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    expect(sentTypes(ws)).toEqual(['join'])

    detachRoom()
    expect(sentTypes(ws)).not.toContain('leave')
    expect(ws.readyState).toBe(FakeWebSocket.CLOSED)
    expect(localStorage.getItem('junqi.online.room')).toContain('ABCD')
    expect(vi.mocked(window.setTimeout).mock.calls.length).toBe(0)
  })

  it('重连退避指数增长，手动重连会取消定时器并复位退避', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const timers = vi.mocked(window.setTimeout)
    connect()
    const first = FakeWebSocket.instances[0]!
    first.open()
    first.close()
    expect(timers.mock.calls[0]?.[1]).toBe(1000)

    const retry = timers.mock.calls[0]?.[0] as unknown as () => void
    retry()
    const second = FakeWebSocket.instances[1]!
    second.close()
    expect(timers.mock.calls[1]?.[1]).toBe(2000)

    reconnect()
    expect(vi.mocked(window.clearTimeout).mock.calls.length).toBeGreaterThan(0)
    const third = FakeWebSocket.instances[2]!
    third.open()
    third.close()
    expect(timers.mock.calls[2]?.[1]).toBe(1000)
  })
})
