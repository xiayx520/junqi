import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { createRandomLayouts } from '../../src/game/setup'
import type { Seat } from '../../src/game/types'
import { RULES_VERSION, type ServerMessage, type Snapshot } from '../../src/net/protocol'
import { exportRatings, importRatings } from '../room'
import { attachJunqiServer } from '../roomServer'

interface TestClient {
  ws: WebSocket
  messages: ServerMessage[]
}

const servers = new Set<HttpServer>()
const clients = new Set<WebSocket>()
const tempDirs: string[] = []

const startServer = async (dataDir?: string) => {
  const dir = dataDir ?? mkdtempSync(join(tmpdir(), 'junqi-r6b-'))
  if (!dataDir) tempDirs.push(dir)
  process.env.JUNQI_DATA_DIR = dir
  const server = createServer()
  servers.add(server)
  attachJunqiServer(server, { heartbeatIntervalMs: 60_000 })
  const listening = once(server, 'listening')
  server.listen(0, '127.0.0.1')
  await listening
  const port = (server.address() as AddressInfo).port
  return { server, dataDir: dir, url: `ws://127.0.0.1:${port}/ws` }
}

const stopServer = async (server: HttpServer) => {
  if (!servers.has(server)) return
  server.emit('close')
  if (server.listening) {
    const closed = once(server, 'close')
    server.close()
    await closed
  }
  servers.delete(server)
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

const createRoom = async (client: TestClient, name: string, token: string) => {
  const from = client.messages.length
  send(client, {
    type: 'create',
    name,
    visibility: 'open',
    token,
    version: RULES_VERSION,
  })
  return waitFor<Snapshot>(client, (msg) => msg.type === 'snapshot' || msg.type === 'error', from)
}

const joinRoom = async (
  client: TestClient,
  roomId: string,
  name: string,
  token: string,
  spectate?: boolean,
) => {
  const from = client.messages.length
  send(client, {
    type: 'join',
    roomId,
    name,
    token,
    version: RULES_VERSION,
    ...(spectate === undefined ? {} : { spectate }),
  })
  return waitFor<Snapshot>(client, (msg) => msg.type === 'snapshot' || msg.type === 'error', from)
}

const lockDb = (dataDir: string) => {
  const db = new DatabaseSync(join(dataDir, 'junqi.sqlite'))
  db.exec('BEGIN EXCLUSIVE')
  return db
}

const releaseDb = (db: DatabaseSync) => {
  try {
    db.exec('ROLLBACK')
  } catch {
    // 释放锁失败时忽略，close 会清理连接
  }
  db.close()
}

const readPersistedRoom = (db: DatabaseSync, roomId: string) => {
  const row = db.prepare('SELECT data FROM rooms WHERE id = ?').get(roomId) as
    | { data: string }
    | undefined
  return row ? (JSON.parse(row.data) as Record<string, unknown>) : undefined
}

const readPersistedRoomFromFile = (dataDir: string, roomId: string) => {
  const db = new DatabaseSync(join(dataDir, 'junqi.sqlite'))
  try {
    return readPersistedRoom(db, roomId)
  } finally {
    db.close()
  }
}

const persistedSeatTokens = (persisted: Record<string, unknown> | undefined) =>
  Array.isArray(persisted?.seats)
    ? (persisted.seats as Array<{ token?: string } | null>).map((seat) => seat?.token ?? null)
    : null

const closeClient = async (client: TestClient) => {
  if (client.ws.readyState === WebSocket.CLOSED) return
  const closed = once(client.ws, 'close')
  client.ws.close()
  await closed
  clients.delete(client.ws)
}

const latestSnapshot = (client: TestClient): Snapshot => {
  for (let index = client.messages.length - 1; index >= 0; index -= 1) {
    const msg = client.messages[index]
    if (msg.type === 'snapshot') return msg
  }
  throw new Error('no snapshot')
}

const setupPlayRoom = async (url: string) => {
  const owner = await openClient(url)
  const created = await createRoom(owner, '甲', 'play-tok-0')
  expect(created.type).toBe('snapshot')
  const roomId = created.roomId
  const rest: TestClient[] = []
  for (let seat = 1; seat < 4; seat += 1) {
    const client = await openClient(url)
    const joined = await joinRoom(client, roomId, ['甲', '乙', '丙', '丁'][seat], `play-tok-${seat}`)
    expect(joined.type).toBe('snapshot')
    rest.push(client)
  }
  const all = [owner, ...rest]
  const layouts = createRandomLayouts()
  for (let seat = 0; seat < 4; seat += 1) {
    const from = all[seat].messages.length
    send(all[seat], { type: 'layout', layout: layouts[seat as Seat] })
    await waitFor<Snapshot>(
      all[seat],
      (msg) => msg.type === 'snapshot' || msg.type === 'error',
      from,
    )
  }
  expect(latestSnapshot(owner).status).toBe('play')
  return { roomId, clients: all, latestSnapshot }
}

beforeEach(() => {
  importRatings({})
})

afterEach(async () => {
  for (const ws of clients) {
    if (ws.readyState !== WebSocket.CLOSED) ws.terminate()
  }
  clients.clear()
  for (const server of [...servers]) await stopServer(server)
  delete process.env.JUNQI_DATA_DIR
  importRatings({})
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
})

describe('R6B 网关令牌落盘与身份边界回归', () => {
  it('R6B-01 满员房同连接换新令牌重入落盘失败完整回滚旧座位、旧积分与新令牌既有评分', async () => {
    importRatings({ 'old-token': 10, 'new-token': 30 })
    const { server, dataDir, url } = await startServer()
    const owner = await openClient(url)
    const created = await createRoom(owner, '甲', 'old-token')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId
    for (let index = 1; index < 4; index += 1) {
      const player = await openClient(url)
      const joined = await joinRoom(player, roomId, ['甲', '乙', '丙', '丁'][index], `seat-${index}`)
      expect(joined.type).toBe('snapshot')
    }

    const lock = lockDb(dataDir)
    const from = owner.messages.length
    send(owner, {
      type: 'join',
      roomId,
      name: '甲',
      token: 'new-token',
      version: RULES_VERSION,
    })
    const rejoined = await waitFor<Snapshot>(
      owner,
      (msg) => msg.type === 'snapshot' || msg.type === 'error',
      from,
    )
    expect(rejoined.type).toBe('snapshot')
    expect(rejoined.yourToken).toBe('old-token')
    expect(exportRatings()['old-token']).toBe(10)
    expect(exportRatings()['new-token']).toBe(30)
    releaseDb(lock)

    // 解锁后触发一次正常落盘，确认内存座位的归属与积分也已回滚
    const renameFrom = owner.messages.length
    send(owner, { type: 'rename', name: '甲二' })
    await waitFor<Snapshot>(
      owner,
      (msg) => msg.type === 'snapshot' && msg.seats[0]?.name === '甲二',
      renameFrom,
    )
    await stopServer(server)
    const persisted = readPersistedRoomFromFile(dataDir, roomId)
    const seat0 = Array.isArray(persisted?.seats)
      ? ((persisted.seats as Array<{ token?: string; score?: number } | null>)[0] ?? null)
      : null
    expect({
      token: seat0?.token,
      score: seat0?.score,
      oldRating: exportRatings()['old-token'],
      newRating: exportRatings()['new-token'],
    }).toEqual({ token: 'old-token', score: 10, oldRating: 10, newRating: 30 })
  })

  it('R6B-03 落盘失败时 create 返回错误且不签发座位凭证，解锁后可正常建房入座', async () => {
    const { server, dataDir, url } = await startServer()
    const lock = lockDb(dataDir)
    const creator = await openClient(url)
    const failed = await createRoom(creator, '甲', 'create-owner-token')
    expect(failed.type).toBe('error')
    expect(creator.messages.some((msg) => msg.type === 'snapshot')).toBe(false)
    const count = lock.prepare('SELECT COUNT(*) AS count FROM rooms').get() as { count: number }
    expect(count.count).toBe(0)
    releaseDb(lock)

    const created = await createRoom(creator, '甲', 'create-owner-token')
    expect(created.type).toBe('snapshot')
    expect(created.yourToken).toBe('create-owner-token')
    const joiner = await openClient(url)
    const joined = await joinRoom(joiner, created.roomId, '乙', 'join-token')
    expect(joined.type).toBe('snapshot')
    expect(joined.you).toBe(1)
    await stopServer(server)
    const persisted = readPersistedRoomFromFile(dataDir, created.roomId)
    expect(persistedSeatTokens(persisted)).toEqual([
      created.yourToken,
      'join-token',
      null,
      null,
    ])
  })

  it('R6B-03 新玩家 join 与 leave 落盘失败时返回错误且不下发未落盘快照，解锁后一致生效', async () => {
    const { server, dataDir, url } = await startServer()
    const owner = await openClient(url)
    const created = await createRoom(owner, '甲', 'owner-token')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId

    const lock = lockDb(dataDir)
    const ownerFromJoin = owner.messages.length
    const guest = await openClient(url)
    const failedJoin = await joinRoom(guest, roomId, '乙', 'guest-token')
    expect(failedJoin.type).toBe('error')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(
      owner.messages
        .slice(ownerFromJoin)
        .some((msg) => msg.type === 'snapshot' && msg.seats[1] !== null),
    ).toBe(false)
    expect(persistedSeatTokens(readPersistedRoom(lock, roomId))![1]).toBeNull()
    releaseDb(lock)

    const joined = await joinRoom(guest, roomId, '乙', 'guest-token')
    expect(joined.type).toBe('snapshot')
    expect(joined.you).toBe(1)

    const lock2 = lockDb(dataDir)
    const guestFromLeave = guest.messages.length
    const ownerFromLeave = owner.messages.length
    send(guest, { type: 'leave' })
    const failedLeave = await waitFor(
      guest,
      (msg) => msg.type === 'error' || msg.type === 'snapshot',
      guestFromLeave,
    )
    expect(failedLeave.type).toBe('error')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(
      owner.messages
        .slice(ownerFromLeave)
        .some((msg) => msg.type === 'snapshot' && msg.seats[1] === null),
    ).toBe(false)
    const persistedWhileLocked = persistedSeatTokens(readPersistedRoom(lock2, roomId))![1]
    releaseDb(lock2)

    const ownerFromRetry = owner.messages.length
    send(guest, { type: 'leave' })
    const afterLeave = await waitFor<Snapshot>(
      owner,
      (msg) => msg.type === 'snapshot' && msg.seats[1] === null,
      ownerFromRetry,
    )
    expect(afterLeave.seats[1]).toBeNull()
    await stopServer(server)
    const persistedAfterLeave = persistedSeatTokens(
      readPersistedRoomFromFile(dataDir, roomId),
    )![1]
    expect({ persistedWhileLocked, persistedAfterLeave }).toEqual({
      persistedWhileLocked: 'guest-token',
      persistedAfterLeave: null,
    })
  })

  it('R6B-04 旁观令牌与玩家座位令牌冲突时清理幽灵旁观并限制旁观动作与聊天归属', async () => {
    const { server, url } = await startServer()
    const owner = await openClient(url)
    const created = await createRoom(owner, '房主', 'owner-token')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId

    const spectator = await openClient(url)
    const spectated = await joinRoom(spectator, roomId, '旁观', 'shared-token', true)
    expect(spectated.type).toBe('snapshot')
    expect(spectated.you).toBeNull()

    const player = await openClient(url)
    const joined = await joinRoom(player, roomId, '棋手', 'shared-token')
    expect(joined.type).toBe('snapshot')
    expect(joined.you).toBe(1)

    const listFrom = owner.messages.length
    send(owner, { type: 'rooms' })
    const list = await waitFor<Extract<ServerMessage, { type: 'room-list' }>>(
      owner,
      (msg) => msg.type === 'room-list',
      listFrom,
    )
    const summary = list.rooms.find((room) => room.id === roomId)

    const layoutFrom = spectator.messages.length
    send(spectator, { type: 'layout', layout: createRandomLayouts()[1] })
    const layoutReply = await waitFor(
      spectator,
      (msg) => msg.type === 'error' || msg.type === 'snapshot',
      layoutFrom,
    )
    expect(layoutReply.type).toBe('error')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(latestSnapshot(owner).seats[1]?.confirmed).toBe(false)

    const chatFrom = owner.messages.length
    send(spectator, { type: 'chat', text: '旁观者消息' })
    const chatted = await waitFor<Snapshot>(
      owner,
      (msg) => msg.type === 'snapshot' && msg.chat.some((item) => item.text === '旁观者消息'),
      chatFrom,
    )
    const entry = chatted.chat.find((item) => item.text === '旁观者消息')
    await stopServer(server)
    expect({
      spectators: summary?.spectators ?? -1,
      layoutAccepted: latestSnapshot(owner).seats[1]?.confirmed ?? null,
      chatSeat: entry?.seat,
      chatName: entry?.name,
    }).toEqual({
      spectators: 0,
      layoutAccepted: false,
      chatSeat: null,
      chatName: '旁观',
    })
  })

  it('R6B-05 setup 阶段重连令牌轮换落盘失败后解锁自动重试并下发新令牌', async () => {
    const { server, dataDir, url } = await startServer()
    const first = await openClient(url)
    const created = await createRoom(first, '甲', 'retry-old')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId
    await closeClient(first)

    const lock = lockDb(dataDir)
    const second = await openClient(url)
    const joined = await joinRoom(second, roomId, '甲', 'retry-old')
    expect(joined.type).toBe('snapshot')
    expect(joined.yourToken).toBe('retry-old')
    expect(joined.logs.some((line) => line.includes('已恢复旧令牌'))).toBe(true)
    releaseDb(lock)

    const afterUnlock = second.messages.length
    const rotated = await waitFor<Snapshot>(
      second,
      (msg) =>
        msg.type === 'snapshot' &&
        typeof msg.yourToken === 'string' &&
        msg.yourToken !== '' &&
        msg.yourToken !== 'retry-old',
      afterUnlock,
      2500,
    )
    expect(rotated.yourToken).toBeTruthy()
    expect(rotated.yourToken).not.toBe('retry-old')
    await stopServer(server)
    const persisted = readPersistedRoomFromFile(dataDir, roomId)
    expect(persistedSeatTokens(persisted)![0]).toBe(rotated.yourToken)
  })

  it('R6B-06 重启前开启的 AI 代管随房间恢复并在重启后继续自动代走', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'junqi-r6b-takeover-'))
    tempDirs.push(dataDir)
    const first = await startServer(dataDir)
    const { roomId, clients: all } = await setupPlayRoom(first.url)
    const snapshots = all.map((client) => latestSnapshot(client))
    const tokens = snapshots.map((snap) => snap.yourToken ?? '')
    const names = ['甲', '乙', '丙', '丁']
    expect(snapshots[0].game?.turn).toBe(0)

    await closeClient(all[0])
    // 等待服务端处理 ws close 并把 0 号位标记离线，避免客户端 close 事件早于服务端 handleClose 的竞态
    await waitFor<Snapshot>(
      all[2],
      (msg) => msg.type === 'snapshot' && msg.seats[0]?.connected === false,
      0,
    )
    const offFrom = all[2].messages.length
    send(all[2], { type: 'takeover', seat: 0, enabled: true })
    const off = await waitFor<Snapshot>(
      all[2],
      (msg) => msg.type === 'snapshot' && msg.takeover[0] === true,
      offFrom,
    )
    expect(off.takeover[0]).toBe(true)
    await stopServer(first.server)
    for (const client of all.slice(1)) client.ws.terminate()
    clients.clear()
    const persisted = readPersistedRoomFromFile(dataDir, roomId) as
      | { takeover?: Record<string, boolean> }
      | undefined
    expect(persisted?.takeover?.[0]).toBe(true)

    const second = await startServer(dataDir)
    const restoredClients: TestClient[] = []
    for (let seat = 1; seat < 4; seat += 1) {
      const client = await openClient(second.url)
      const joined = await joinRoom(client, roomId, names[seat], tokens[seat])
      expect(joined.type).toBe('snapshot')
      restoredClients.push(client)
    }
    const restored = await waitFor<Snapshot>(
      restoredClients[0],
      (msg) => msg.type === 'snapshot' && (msg.game?.moveCount ?? 0) >= 1,
      0,
      2500,
    )
    await stopServer(second.server)
    expect({
      takeover: restored.takeover[0],
      moveCount: restored.game?.moveCount ?? 0,
    }).toEqual({ takeover: true, moveCount: 1 })
  })
})
