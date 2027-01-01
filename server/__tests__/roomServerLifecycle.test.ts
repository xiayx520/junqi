import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { RULES_VERSION } from '../../src/net/protocol'
import { PERSIST_SCHEMA_VERSION, Persistence } from '../persist'
import { createRoom } from '../room'
import { attachJunqiServer } from '../roomServer'

const servers = new Set<HttpServer>()
const clients = new Set<WebSocket>()
const tempDirs: string[] = []
let previousCwd = ''
let previousDataDir: string | undefined

const makeTempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'junqi-lifecycle-'))
  tempDirs.push(dir)
  return dir
}

const startServer = async () => {
  const server = createServer()
  servers.add(server)
  attachJunqiServer(server)
  const listening = once(server, 'listening')
  server.listen(0, '127.0.0.1')
  await listening
  const port = (server.address() as AddressInfo).port
  return { server, url: `ws://127.0.0.1:${port}/ws` }
}

const closeServer = async (server: HttpServer) => {
  if (!servers.has(server)) return
  // 模拟 Vite 在仍有升级连接时进入关闭生命周期，再等待裸 HTTP 服务真正关闭。
  server.emit('close')
  if (server.listening) {
    const closed = once(server, 'close')
    server.close()
    await closed
  }
  servers.delete(server)
}

const openClient = async (url: string) => {
  const ws = new WebSocket(url)
  clients.add(ws)
  await once(ws, 'open')
  return ws
}

const receive = (ws: WebSocket) =>
  new Promise<Record<string, unknown>>((resolve) => {
    ws.once('message', (raw) => resolve(JSON.parse(raw.toString()) as Record<string, unknown>))
  })

beforeEach(() => {
  previousCwd = process.cwd()
  previousDataDir = process.env.JUNQI_DATA_DIR
})

afterEach(async () => {
  for (const ws of clients) {
    if (ws.readyState !== WebSocket.CLOSED) ws.terminate()
  }
  clients.clear()
  for (const server of [...servers]) await closeServer(server)
  process.chdir(previousCwd)
  if (previousDataDir === undefined) delete process.env.JUNQI_DATA_DIR
  else process.env.JUNQI_DATA_DIR = previousDataDir
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
})

describe('联机服务关闭生命周期', () => {
  it('关闭会终止客户端，迟到 close 不会重建临时或默认 SQLite', async () => {
    const dataDir = join(makeTempDir(), 'isolated')
    const redirectedCwd = makeTempDir()
    process.env.JUNQI_DATA_DIR = dataDir
    const { server, url } = await startServer()
    const ws = await openClient(url)
    const snapshot = receive(ws)
    ws.send(
      JSON.stringify({
        type: 'create',
        name: '玩家',
        visibility: 'dark',
        token: 'lifecycle-token',
        version: RULES_VERSION,
      }),
    )
    expect(await snapshot).toMatchObject({ type: 'snapshot' })
    expect(existsSync(join(dataDir, 'junqi.sqlite'))).toBe(true)

    process.chdir(redirectedCwd)
    const clientClosed = once(ws, 'close')
    // 先进入服务关闭生命周期，再删除配置与数据目录，最后送达迟到 close。
    server.emit('close')
    await new Promise((resolve) => setTimeout(resolve, 0))
    delete process.env.JUNQI_DATA_DIR
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    if (ws.readyState !== WebSocket.CLOSED) ws.close()
    await clientClosed
    expect(ws.readyState).toBe(WebSocket.CLOSED)

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(existsSync(dataDir)).toBe(false)
    expect(existsSync(join(redirectedCwd, 'server', 'data'))).toBe(false)
    if (server.listening) {
      const closed = once(server, 'close')
      server.close()
      await closed
    }
    servers.delete(server)
  })

  it('重新 attach 会复位关闭状态并创建新的 WebSocket 服务', async () => {
    process.env.JUNQI_DATA_DIR = join(makeTempDir(), 'restart')
    const first = await startServer()
    const firstClient = await openClient(first.url)
    const firstClosed = once(firstClient, 'close')
    await closeServer(first.server)
    await firstClosed

    const second = await startServer()
    const secondClient = await openClient(second.url)
    const response = receive(secondClient)
    secondClient.send(JSON.stringify({ type: 'rooms' }))
    expect(await response).toMatchObject({ type: 'room-list' })
    const secondClosed = once(secondClient, 'close')
    await closeServer(second.server)
    await secondClosed
  })

  it('缺少 confirmed 的持久化房间恢复后可正常加入并返回快照（R4B-01）', async () => {
    const dataDir = join(makeTempDir(), 'restore-nested')
    const room = createRoom('ZZZZ', 'token-a', '甲', 'open')
    const corrupted = { ...room } as Record<string, unknown>
    delete corrupted.confirmed
    const store = new Persistence(dataDir, 0)
    expect(
      store.saveNow(() => ({
        schemaVersion: PERSIST_SCHEMA_VERSION,
        rulesVersion: RULES_VERSION,
        rooms: [corrupted as never],
        ratings: {},
      })),
    ).toBe(true)
    store.close()

    process.env.JUNQI_DATA_DIR = dataDir
    const { url } = await startServer()
    const ws = await openClient(url)
    const response = receive(ws)
    ws.send(
      JSON.stringify({
        type: 'join',
        roomId: 'ZZZZ',
        name: '甲',
        token: 'token-a',
        version: RULES_VERSION,
      }),
    )
    expect(await response).toMatchObject({ type: 'snapshot', roomId: 'ZZZZ' })
  })
})
