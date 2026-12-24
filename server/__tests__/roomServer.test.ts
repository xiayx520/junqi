import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { attachJunqiServer, MAX_WS_PAYLOAD_BYTES } from '../roomServer'

const clients = new Set<WebSocket>()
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
  attachJunqiServer(httpServer)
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
})
