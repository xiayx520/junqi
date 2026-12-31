import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { getAllLegalMoves } from '../../src/game/moves'
import { createRandomLayouts } from '../../src/game/setup'
import type { Seat } from '../../src/game/types'
import { RULES_VERSION, type ServerMessage, type Snapshot } from '../../src/net/protocol'
import { attachJunqiServer, MAX_WS_PAYLOAD_BYTES } from '../roomServer'

const clients = new Set<WebSocket>()
// 心跳测试使用较宽间隔，避免并发跑测试时因 CPU 卡顿误判断连
const HEARTBEAT_INTERVAL_MS = 150
let httpServer: HttpServer
let dataDir = ''
let url = ''

const openClient = async () => {
  const ws = new WebSocket(url)
  clients.add(ws)
  await once(ws, 'open')
  return ws
}

const receive = (ws: WebSocket) =>
  new Promise<Record<string, unknown>>((resolve) => {
    ws.once('message', (raw) => resolve(JSON.parse(raw.toString()) as Record<string, unknown>))
  })

const exchange = (ws: WebSocket, message: unknown) => {
  const response = receive(ws)
  ws.send(typeof message === 'string' ? message : JSON.stringify(message))
  return response
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'junqi-room-server-'))
  process.env.JUNQI_DATA_DIR = dataDir
  httpServer = createServer()
  attachJunqiServer(httpServer, { heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS })
  httpServer.listen(0, '127.0.0.1')
  await once(httpServer, 'listening')
  const port = (httpServer.address() as AddressInfo).port
  url = `ws://127.0.0.1:${port}/ws`
})

afterEach(async () => {
  await Promise.all(
    [...clients].map(async (ws) => {
      clients.delete(ws)
      if (ws.readyState === WebSocket.CLOSED) return
      const closed = once(ws, 'close')
      ws.close()
      await closed
    }),
  )
})

afterAll(async () => {
  if (httpServer.listening) {
    httpServer.close()
    await once(httpServer, 'close')
  }
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  delete process.env.JUNQI_DATA_DIR
})

describe('WebSocket 网关边界', () => {
  it('无法解析或字段错误的消息返回统一错误且不断开连接', async () => {
    const ws = await openClient()
    expect(await exchange(ws, '{')).toMatchObject({ type: 'error', message: '消息格式或字段错误' })
    expect(await exchange(ws, { type: 'chat', text: {} })).toMatchObject({
      type: 'error',
      message: '消息格式或字段错误',
    })
    expect(await exchange(ws, { type: 'rooms' })).toMatchObject({ type: 'room-list' })
  })

  it('未入座的房间列表请求也按独立连接限流', async () => {
    const ws = await openClient()
    const messages: Array<Record<string, unknown>> = []
    ws.on('message', (raw) => messages.push(JSON.parse(raw.toString()) as Record<string, unknown>))
    for (let index = 0; index < 13; index += 1) ws.send(JSON.stringify({ type: 'rooms' }))
    await vi.waitFor(() => expect(messages).toHaveLength(13))
    expect(messages.filter((message) => message.type === 'room-list')).toHaveLength(12)
    expect(messages.filter((message) => message.type === 'error')).toHaveLength(1)
    expect(messages[12]).toMatchObject({ type: 'error', message: '操作过于频繁，请稍后再试' })
  })

  it('超过 64 KiB 的消息由服务端按 1009 关闭', async () => {
    const ws = await openClient()
    const closed = once(ws, 'close')
    ws.send('x'.repeat(MAX_WS_PAYLOAD_BYTES + 1))
    const [code] = (await closed) as [number]
    expect(code).toBe(1009)
  })

  it('同一 actionId 的重复走子只执行一次并返回最新快照', async () => {
    const players = [await openClient(), await openClient(), await openClient(), await openClient()]
    const queues = new Map<WebSocket, ServerMessage[]>()
    for (const ws of players) {
      const queue: ServerMessage[] = []
      queues.set(ws, queue)
      ws.on('message', (raw) => queue.push(JSON.parse(raw.toString()) as ServerMessage))
    }
    const waitForSnapshot = async (ws: WebSocket, predicate: (snapshot: Snapshot) => boolean) => {
      await vi.waitFor(
        () => {
          const matched = queues
            .get(ws)!
            .some((message) => message.type === 'snapshot' && predicate(message))
          expect(matched).toBe(true)
        },
        { timeout: 5000, interval: 10 },
      )
      return queues.get(ws)!.findLast(
        (message): message is Snapshot => message.type === 'snapshot' && predicate(message),
      )!
    }

    const created = receive(players[0])
    players[0].send(
      JSON.stringify({
        type: 'create',
        name: '甲',
        visibility: 'open',
        token: 'idempotency-0',
        version: RULES_VERSION,
      }),
    )
    const roomId = String((await created).roomId)
    for (let seat = 1; seat < 4; seat += 1) {
      players[seat].send(
        JSON.stringify({
          type: 'join',
          roomId,
          name: `玩家${seat}`,
          token: `idempotency-${seat}`,
          version: RULES_VERSION,
        }),
      )
      await waitForSnapshot(players[seat], (snapshot) => snapshot.roomId === roomId)
    }

    const layouts = createRandomLayouts()
    players.forEach((ws, seat) => {
      ws.send(
        JSON.stringify({ type: 'layout', layout: layouts[seat as Seat], actionId: `layout-${seat}` }),
      )
    })
    const playing = await waitForSnapshot(players[0], (snapshot) => snapshot.status === 'play')
    const move = getAllLegalMoves(playing.game!, 0)[0]!
    const action = JSON.stringify({ type: 'move', ...move, actionId: 'move-once' })
    players[0].send(action)
    players[0].send(action)
    await waitForSnapshot(players[0], (snapshot) => (snapshot.game?.moveCount ?? 0) > 0)
    await new Promise((resolve) => setTimeout(resolve, 80))
    const latest = queues
      .get(players[0])!
      .filter((message): message is Snapshot => message.type === 'snapshot')
      .at(-1)!
    expect(latest.game!.moveCount).toBe(1)
    expect(queues.get(players[0])!.some((message) => message.type === 'error')).toBe(false)
  })

  it('切换目标房间失败时保留原房间与进行中的对局，不误判逃跑', async () => {
    const sockets = await Promise.all(Array.from({ length: 7 }, () => openClient()))
    const queues = sockets.map((ws) => {
      const messages: ServerMessage[] = []
      ws.on('message', (raw) => messages.push(JSON.parse(raw.toString()) as ServerMessage))
      return messages
    })
    const waitFor = async (
      index: number,
      predicate: (message: ServerMessage) => boolean,
      timeout = 5000,
    ) => {
      await vi.waitFor(
        () => {
          expect(queues[index].findLast(predicate)).toBeTruthy()
        },
        { timeout, interval: 10 },
      )
      return queues[index].findLast(predicate)!
    }
    const send = (index: number, message: unknown) =>
      sockets[index].send(JSON.stringify({ version: RULES_VERSION, ...(message as object) }))

    // 房间 1：Alice 与 Bob 对位双人开局并走一步
    send(0, { type: 'create', name: 'Alice', visibility: 'open', token: 'switch-a' })
    const roomOne = String(
      ((await waitFor(0, (message) => message.type === 'snapshot')) as Snapshot).roomId,
    )
    send(1, { type: 'join', roomId: roomOne, name: 'Bob', token: 'switch-b' })
    await waitFor(1, (message) => message.type === 'snapshot')
    send(1, { type: 'swap-request', targetSeat: 2 })
    await waitFor(
      1,
      (message) => message.type === 'snapshot' && message.seats[2]?.name === 'Bob',
    )
    const layouts = createRandomLayouts()
    send(0, { type: 'layout', layout: layouts[0] })
    send(1, { type: 'layout', layout: layouts[2] })
    const playing = (await waitFor(
      0,
      (message) => message.type === 'snapshot' && message.status === 'play',
    )) as Snapshot
    expect(playing.seats[0]?.name).toBe('Alice')
    const move = getAllLegalMoves(playing.game!, 0)[0]!
    send(0, { type: 'move', ...move })

    // 房间 2：另外四人坐满
    send(2, { type: 'create', name: 'C', visibility: 'open', token: 'switch-c' })
    const roomTwo = String(
      ((await waitFor(2, (message) => message.type === 'snapshot')) as Snapshot).roomId,
    )
    for (let index = 3; index < 6; index += 1) {
      send(index, {
        type: 'join',
        roomId: roomTwo,
        name: `P${index}`,
        token: `switch-${index}`,
      })
      await waitFor(index, (message) => message.type === 'snapshot')
    }
    await waitFor(
      2,
      (message) => message.type === 'snapshot' && message.seats.every((seat) => seat !== null),
    )

    // Alice 尝试切到已满房间失败：应保持在房间 1 的对局座位
    send(0, { type: 'join', roomId: roomTwo, name: 'Alice', token: 'switch-a' })
    const error = await waitFor(0, (message) => message.type === 'error')
    expect(error).toMatchObject({ type: 'error', message: '房间已满' })

    send(0, { type: 'chat', text: '仍在原房间' })
    const afterA = (await waitFor(
      0,
      (message) =>
        message.type === 'snapshot' &&
        message.roomId === roomOne &&
        message.chat.some((item) => item.text === '仍在原房间'),
    )) as Snapshot
    const afterB = (await waitFor(
      1,
      (message) =>
        message.type === 'snapshot' &&
        message.roomId === roomOne &&
        message.chat.some((item) => item.text === '仍在原房间'),
    )) as Snapshot
    expect(afterA.status).toBe('play')
    expect(afterA.seats[0]?.name).toBe('Alice')
    expect(afterB.status).toBe('play')
    expect(afterB.game?.winner).toBeNull()
    expect(afterB.logs.some((line) => line.includes('逃跑'))).toBe(false)
  })

  it('同令牌新标签页入房会主动通知旧连接座位已被替换', async () => {
    const oldClient = await openClient()
    const newClient = await openClient()
    const oldQueue: ServerMessage[] = []
    oldClient.on('message', (raw) => oldQueue.push(JSON.parse(raw.toString()) as ServerMessage))
    oldClient.send(
      JSON.stringify({
        type: 'create',
        name: '旧标签',
        visibility: 'open',
        token: 'shared-token',
        version: RULES_VERSION,
      }),
    )
    await vi.waitFor(() => {
      expect(oldQueue.some((message) => message.type === 'snapshot')).toBe(true)
    })
    const roomId = String(
      (oldQueue.findLast((message) => message.type === 'snapshot') as Snapshot).roomId,
    )

    const newQueue: ServerMessage[] = []
    newClient.on('message', (raw) => newQueue.push(JSON.parse(raw.toString()) as ServerMessage))
    newClient.send(
      JSON.stringify({
        type: 'join',
        roomId,
        name: '新标签',
        token: 'shared-token',
        version: RULES_VERSION,
      }),
    )
    await vi.waitFor(() => {
      expect(newQueue.some((message) => message.type === 'snapshot')).toBe(true)
    })
    await vi.waitFor(() => {
      expect(
        oldQueue.some((message) => message.type === 'error' && message.code === 'session-replaced'),
      ).toBe(true)
    })
    const replaced = oldQueue.find(
      (message): message is { type: 'error'; code?: string; message: string } =>
        message.type === 'error' && message.code === 'session-replaced',
    )
    expect(replaced?.message).toContain('其他标签页')
    const newSnapshot = newQueue.findLast(
      (message): message is Snapshot => message.type === 'snapshot',
    )!
    expect(newSnapshot.seats[0]?.name).toBe('新标签')
    expect(newSnapshot.yourToken).not.toBe('shared-token')

    // 旧连接已被清理出房间，后续操作不会落到新标签页的座位
    oldClient.send(JSON.stringify({ type: 'chat', text: '旧标签仍在操作' }))
    await vi.waitFor(() => {
      expect(
        oldQueue.some(
          (message) =>
            message.type === 'error' &&
            message.code !== 'session-replaced' &&
            message.message.includes('请先创建或加入房间'),
        ),
      ).toBe(true)
    })
    expect(newQueue.some((message) => message.type === 'snapshot' && message.chat.length > 0)).toBe(
      false,
    )
  })

  it('正常客户端自动回应心跳并保持连接', async () => {
    const ws = await openClient()
    await new Promise((resolve) => setTimeout(resolve, HEARTBEAT_INTERVAL_MS * 3))
    expect(await exchange(ws, { type: 'rooms' })).toMatchObject({ type: 'room-list' })
    expect(ws.readyState).toBe(WebSocket.OPEN)
  })

  it('连续不回应心跳的失效连接会被服务端终止', async () => {
    const ws = new WebSocket(url, { autoPong: false })
    clients.add(ws)
    await once(ws, 'open')
    const closed = once(ws, 'close')
    const [code] = (await closed) as [number]
    expect(code).toBe(1006)
  })
})
