import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { RULES_VERSION, type ServerMessage, type Snapshot } from '../../src/net/protocol'
import { attachJunqiServer } from '../roomServer'

let httpServer: HttpServer
let dataDir = ''
let url = ''
const clients = new Set<WebSocket>()

const openClient = async () => {
  const ws = new WebSocket(url)
  clients.add(ws)
  await once(ws, 'open')
  return ws
}

const waitFor = async (
  ws: WebSocket,
  predicate: (msg: ServerMessage) => boolean,
  ms = 4000,
) => {
  const queue: ServerMessage[] = []
  const listener = (raw: import('ws').RawData) => {
    queue.push(JSON.parse(raw.toString()) as ServerMessage)
  }
  ws.on('message', listener)
  try {
    const start = Date.now()
    while (Date.now() - start < ms) {
      const found = queue.find(predicate)
      if (found) return found
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('timeout waiting for server message')
  } finally {
    ws.off('message', listener)
  }
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'junqi-r5b-server-'))
  process.env.JUNQI_DATA_DIR = dataDir
  httpServer = createServer()
  attachJunqiServer(httpServer, { heartbeatIntervalMs: 60_000 })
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
      ws.terminate()
      await closed
    }),
  )
})

afterAll(async () => {
  for (const ws of clients) ws.terminate()
  clients.clear()
  if (httpServer.listening) {
    const closed = once(httpServer, 'close')
    httpServer.close()
    await closed
  }
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  delete process.env.JUNQI_DATA_DIR
})

const family = '👨‍👩‍👧‍👦'
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/

describe('R5B 服务端 emoji 校验、截断与重连令牌落盘', () => {
  it('组合 emoji 昵称与聊天通过网关校验并完整下发', async () => {
    const ws = await openClient()
    const name = family.repeat(8)
    ws.send(
      JSON.stringify({
        type: 'create',
        name,
        visibility: 'open',
        token: 'r5b-emoji-val',
        version: RULES_VERSION,
      }),
    )
    const created = (await waitFor(
      ws,
      (msg) => msg.type === 'snapshot' || msg.type === 'error',
    )) as Snapshot
    expect(created.type).toBe('snapshot')
    expect(created.seats[0]?.name).toBe(name)

    const chat = family.repeat(30)
    ws.send(JSON.stringify({ type: 'chat', text: chat }))
    const chatted = (await waitFor(
      ws,
      (msg) =>
        msg.type === 'error' ||
        (msg.type === 'snapshot' && msg.chat.some((item) => item.text === chat)),
    )) as Snapshot
    expect(chatted.type).toBe('snapshot')

    // 超过字素上限仍按格式错误拒绝
    ws.send(JSON.stringify({ type: 'chat', text: family.repeat(201) }))
    const rejected = await waitFor(ws, (msg) => msg.type === 'error')
    expect(rejected.type).toBe('error')
  })

  it('创建与改名按字素截断 emoji 昵称且不产生孤立代理项', async () => {
    const source = 'a😀😀😀😀'
    const ws = await openClient()
    ws.send(
      JSON.stringify({
        type: 'create',
        name: source,
        visibility: 'open',
        token: 'r5b-emoji-trunc',
        version: RULES_VERSION,
      }),
    )
    const created = (await waitFor(
      ws,
      (msg) => msg.type === 'snapshot' || msg.type === 'error',
    )) as Snapshot
    expect(created.type).toBe('snapshot')
    expect(created.seats[0]?.name).toBe(source)
    expect(created.seats[0]?.name).not.toMatch(loneSurrogate)

    const eight = '😀'.repeat(8)
    ws.send(JSON.stringify({ type: 'rename', name: eight }))
    const renamed = (await waitFor(
      ws,
      (msg) =>
        msg.type === 'error' ||
        (msg.type === 'snapshot' && msg.seats[0]?.name === eight),
    )) as Snapshot
    expect(renamed.type).toBe('snapshot')
    expect(renamed.seats[0]?.name).toBe(eight)
  })

  it('重连令牌轮换落盘失败时回滚并继续下发已落盘的旧令牌', async () => {
    const oldToken = 'r5b-rotate-old-token'
    const first = await openClient()
    first.send(
      JSON.stringify({
        type: 'create',
        name: '房主',
        visibility: 'open',
        token: oldToken,
        version: RULES_VERSION,
      }),
    )
    const created = (await waitFor(first, (msg) => msg.type === 'snapshot')) as Snapshot
    const roomId = created.roomId
    const closed = once(first, 'close')
    first.close()
    await closed
    clients.delete(first)

    const lockDb = new DatabaseSync(join(dataDir, 'junqi.sqlite'))
    lockDb.exec('BEGIN EXCLUSIVE')
    try {
      const second = await openClient()
      second.send(
        JSON.stringify({
          type: 'join',
          roomId,
          name: '房主',
          token: oldToken,
          version: RULES_VERSION,
        }),
      )
      const joined = (await waitFor(
        second,
        (msg) => msg.type === 'snapshot' || msg.type === 'error',
      )) as Snapshot
      expect(joined.type).toBe('snapshot')
      expect(joined.yourToken).toBe(oldToken)
      expect(joined.logs.some((line) => line.includes('已恢复旧令牌'))).toBe(true)

      const row = lockDb.prepare('SELECT data FROM rooms WHERE id = ?').get(roomId) as
        | { data: string }
        | undefined
      expect(row).toBeTruthy()
      const persisted = JSON.parse(row!.data) as { seats: Array<{ token: string } | null> }
      expect(persisted.seats[0]?.token).toBe(joined.yourToken)
    } finally {
      try {
        lockDb.exec('ROLLBACK')
      } catch {
        // 忽略回滚异常
      }
      lockDb.close()
    }
  })
})
