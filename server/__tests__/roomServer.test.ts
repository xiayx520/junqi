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
