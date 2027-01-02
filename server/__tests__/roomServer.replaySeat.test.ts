import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { resolveReplayEventSeat } from '../../src/game/replayAnalysis'
import { createRandomLayouts } from '../../src/game/setup'
import { RULES_VERSION, type ServerMessage, type Snapshot } from '../../src/net/protocol'
import type { Seat } from '../../src/game/types'
import { importRatings } from '../room'
import { attachJunqiServer } from '../roomServer'

interface TestClient {
  ws: WebSocket
  messages: ServerMessage[]
}

const servers = new Set<HttpServer>()
const clients = new Set<WebSocket>()
const tempDirs: string[] = []

const startServer = async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'junqi-seat-'))
  tempDirs.push(dataDir)
  process.env.JUNQI_DATA_DIR = dataDir
  const server = createServer()
  servers.add(server)
  attachJunqiServer(server, { heartbeatIntervalMs: 60_000 })
  const listening = once(server, 'listening')
  server.listen(0, '127.0.0.1')
  await listening
  const port = (server.address() as AddressInfo).port
  return { server, url: `ws://127.0.0.1:${port}/ws` }
}

const openClient = async (url: string): Promise<TestClient> => {
  const ws = new WebSocket(url)
  clients.add(ws)
  const messages: ServerMessage[] = []
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString()) as ServerMessage))
  await once(ws, 'open')
  return { ws, messages }
}

const send = (client: TestClient, message: Record<string, unknown>) => {
  client.ws.send(JSON.stringify(message))
}

const waitFor = async <T extends ServerMessage>(
  client: TestClient,
  predicate: (message: ServerMessage) => boolean,
  from = 0,
  ms = 3000,
): Promise<T> => {
  const start = Date.now()
  while (Date.now() - start < ms) {
    const found = client.messages.slice(from).find(predicate)
    if (found) return found as T
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(
    `timeout waiting for message; got ${JSON.stringify(client.messages.slice(from)).slice(0, 500)}`,
  )
}

const waitForSnapshot = (client: TestClient, predicate: (snap: Snapshot) => boolean, from = 0) =>
  waitFor<Snapshot>(client, (msg) => msg.type === 'snapshot' && predicate(msg), from)

const latestSnapshot = (client: TestClient): Snapshot => {
  for (let index = client.messages.length - 1; index >= 0; index -= 1) {
    const msg = client.messages[index]
    if (msg.type === 'snapshot') return msg
  }
  throw new Error('no snapshot')
}

beforeEach(() => {
  importRatings({})
})

afterEach(async () => {
  for (const ws of clients) {
    if (ws.readyState !== WebSocket.CLOSED) ws.terminate()
  }
  clients.clear()
  for (const server of [...servers]) {
    servers.delete(server)
    server.emit('close')
    if (server.listening) {
      const closed = once(server, 'close')
      server.close()
      await closed
    }
  }
  delete process.env.JUNQI_DATA_DIR
  importRatings({})
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
})

describe('server#5 replayEvents 稳定结构化座位归属', () => {
  it('pass → 0 号改名 → 1 号复用旧名：历史事件 seat 仍为 0，不随改名错位', async () => {
    const { url } = await startServer()
    const owner = await openClient(url)
    send(owner, { type: 'create', name: '甲', visibility: 'open', token: 't0', version: RULES_VERSION })
    const created = await waitFor<Snapshot>(
      owner,
      (msg) => msg.type === 'snapshot' || msg.type === 'error',
    )
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId

    const clientsList = [owner]
    for (const [seat, name] of [
      [1, '乙'],
      [2, '丙'],
      [3, '丁'],
    ] as const) {
      const client = await openClient(url)
      const from = client.messages.length
      send(client, {
        type: 'join',
        roomId,
        name,
        token: `t${seat}`,
        version: RULES_VERSION,
      })
      const joined = await waitForSnapshot(client, (snap) => snap.you === seat, from)
      expect(joined.you).toBe(seat)
      clientsList.push(client)
    }
    // 房主是 0 号位「甲」
    expect(latestSnapshot(owner).seats[0]?.name).toBe('甲')

    const layouts = createRandomLayouts()
    const playFrom = owner.messages.length
    for (const [seat, client] of clientsList.entries()) {
      send(client, { type: 'layout', layout: layouts[seat as Seat] })
    }
    await waitForSnapshot(owner, (snap) => snap.status === 'play', playFrom)
    expect(latestSnapshot(owner).status).toBe('play')

    // 0 号位跳过 → 服务端应同时下发 text 与稳定结构字段 seat/kind
    const passFrom = owner.messages.length
    send(owner, { type: 'pass' })
    await waitForSnapshot(owner, (snap) => snap.replayEvents.some((e) => e.text.includes('选择跳过')), passFrom)
    const afterPass = latestSnapshot(owner)
    expect(afterPass.replayEvents[0]).toMatchObject({
      step: 1,
      text: '甲 选择跳过（1/5）',
      seat: 0,
      kind: 'skip',
    })

    // 0 号位改名
    const rename0From = owner.messages.length
    send(owner, { type: 'rename', name: '甲新' })
    await waitForSnapshot(owner, (snap) => snap.seats[0]?.name === '甲新', rename0From)
    expect(latestSnapshot(owner).replayEvents[0]).toMatchObject({ seat: 0, kind: 'skip' })

    // 1 号位复用旧名「甲」
    const rename1From = clientsList[1]!.messages.length
    send(clientsList[1]!, { type: 'rename', name: '甲' })
    await waitForSnapshot(clientsList[1]!, (snap) => snap.seats[1]?.name === '甲', rename1From)
    const final = latestSnapshot(owner)
    expect(final.seats.map((slot) => slot?.name)).toEqual(['甲新', '甲', '丙', '丁'])
    expect(final.replayEvents[0]).toMatchObject({
      step: 1,
      text: '甲 选择跳过（1/5）',
      seat: 0,
      kind: 'skip',
    })
    // 客户端按结构化 seat 消费，归属不随旧昵称复用变成 1 号位
    expect(
      resolveReplayEventSeat(
        final.replayEvents[0]!,
        final.seats.map((slot) => slot?.name),
      ),
    ).toBe(0)
    // 全事件均带结构化字段
    expect(final.replayEvents.every((event) => event.seat !== undefined && event.kind !== undefined)).toBe(true)
  })
})
