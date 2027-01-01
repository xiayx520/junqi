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
  const dataDir = mkdtempSync(join(tmpdir(), 'junqi-r7b-'))
  tempDirs.push(dataDir)
  process.env.JUNQI_DATA_DIR = dataDir
  const server = createServer()
  servers.add(server)
  attachJunqiServer(server, { heartbeatIntervalMs: 60_000 })
  const listening = once(server, 'listening')
  server.listen(0, '127.0.0.1')
  await listening
  const port = (server.address() as AddressInfo).port
  return { server, dataDir, url: `ws://127.0.0.1:${port}/ws` }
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

const waitForMessage = <T extends ServerMessage>(
  client: TestClient,
  predicate: (message: ServerMessage) => boolean,
  from = 0,
  ms = 3000,
): Promise<T> =>
  new Promise((resolve, reject) => {
    const started = setTimeout(() => {
      clearInterval(poll)
      reject(
        new Error(
          `timeout waiting for message; got ${JSON.stringify(client.messages.slice(from)).slice(0, 500)}`,
        ),
      )
    }, ms)
    const poll = setInterval(() => {
      const found = client.messages.slice(from).find(predicate)
      if (!found) return
      clearTimeout(started)
      clearInterval(poll)
      resolve(found as T)
    }, 10)
  })

const createRoom = async (client: TestClient, name: string, token: string) => {
  const from = client.messages.length
  send(client, { type: 'create', name, visibility: 'open', token, version: RULES_VERSION })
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

const lockDb = (dataDir: string) => {
  const db = new DatabaseSync(join(dataDir, 'junqi.sqlite'))
  db.exec('BEGIN EXCLUSIVE')
  return db
}

const releaseDb = (db: DatabaseSync) => {
  try {
    db.exec('ROLLBACK')
  } catch {
    // ignore
  }
  db.close()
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

describe('R7B 网关旁观身份、令牌轮换与房间码回归', () => {
  it('R7B-01 旁观同令牌 spectate:true 重连保持旁观且不顶掉玩家', async () => {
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
    const seated = await joinRoom(player, roomId, '棋手', 'shared-token')
    expect(seated.type).toBe('snapshot')
    expect(seated.you).toBe(1)

    await closeClient(spectator)
    const playerFrom = player.messages.length
    const reconnected = await openClient(url)
    const rejoined = await joinRoom(reconnected, roomId, '旁观', 'shared-token', true)
    const playerKicked = player.messages
      .slice(playerFrom)
      .some((msg) => msg.type === 'error' && msg.code === 'session-replaced')
    await stopServer(server)
    expect({
      reconnectYou: rejoined.type === 'snapshot' ? rejoined.you : 'error',
      playerKicked,
      playerSeatName: latestSnapshot(owner).seats[1]?.name ?? null,
    }).toEqual({ reconnectYou: null, playerKicked: false, playerSeatName: '棋手' })
  })

  it('R7B-02 开局令牌轮换不向旁观连接写入玩家新令牌', async () => {
    const { server, url } = await startServer()
    const owner = await openClient(url)
    const created = await createRoom(owner, '甲', 't0')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId
    const p1 = await openClient(url)
    expect((await joinRoom(p1, roomId, '乙', 't1')).type).toBe('snapshot')
    const p2 = await openClient(url)
    expect((await joinRoom(p2, roomId, '丙', 't2')).type).toBe('snapshot')

    const spectator = await openClient(url)
    const spectated = await joinRoom(spectator, roomId, '旁观', 't3', true)
    expect(spectated.type).toBe('snapshot')
    expect(spectated.you).toBeNull()

    const p3 = await openClient(url)
    const seated = await joinRoom(p3, roomId, '丁', 't3')
    expect(seated.type).toBe('snapshot')
    expect(seated.you).toBe(3)

    const layouts = createRandomLayouts()
    const players = [owner, p1, p2, p3]
    for (let seat = 0; seat < 4; seat += 1) {
      const from = players[seat].messages.length
      send(players[seat], { type: 'layout', layout: layouts[seat as Seat] })
      await waitFor<Snapshot>(
        players[seat],
        (msg) => msg.type === 'snapshot' || msg.type === 'error',
        from,
      )
    }
    const playerToken = latestSnapshot(p3).yourToken
    const spectatorSnapshot = await waitFor<Snapshot>(
      spectator,
      (msg) => msg.type === 'snapshot' && msg.status === 'play',
      0,
      2000,
    )
    await stopServer(server)
    expect({
      spectatorYou: spectatorSnapshot.you,
      spectatorToken: spectatorSnapshot.yourToken,
      playerToken,
      leaked: spectatorSnapshot.yourToken === playerToken && playerToken !== 't3',
    }).toEqual({ spectatorYou: null, spectatorToken: 't3', playerToken: expect.any(String), leaked: false })
  })

  it('R7B-05 同房多座位重连轮换失败各自重试，互不覆盖', async () => {
    const { server, dataDir, url } = await startServer()
    const owner = await openClient(url)
    const created = await createRoom(owner, '甲', 'tok-0')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId
    const player = await openClient(url)
    const joined = await joinRoom(player, roomId, '乙', 'tok-1')
    expect(joined.type).toBe('snapshot')

    const lock = lockDb(dataDir)
    const ownerFrom = owner.messages.length
    send(owner, { type: 'join', roomId, name: '甲', token: 'tok-0', version: RULES_VERSION })
    const ownerRetry = await waitFor<Snapshot>(
      owner,
      (msg) => msg.type === 'snapshot' || msg.type === 'error',
      ownerFrom,
    )
    expect(ownerRetry.type).toBe('snapshot')

    const playerFrom = player.messages.length
    send(player, { type: 'join', roomId, name: '乙', token: 'tok-1', version: RULES_VERSION })
    const playerRetry = await waitFor<Snapshot>(
      player,
      (msg) => msg.type === 'snapshot' || msg.type === 'error',
      playerFrom,
    )
    expect(playerRetry.type).toBe('snapshot')
    releaseDb(lock)

    const rotatedPlayer = await waitFor<Snapshot>(
      player,
      (msg) =>
        msg.type === 'snapshot' &&
        typeof msg.yourToken === 'string' &&
        msg.yourToken !== '' &&
        msg.yourToken !== 'tok-1',
      playerFrom,
      2500,
    )
    await new Promise((resolve) => setTimeout(resolve, 200))
    let latestOwnerToken = ''
    for (let index = owner.messages.length - 1; index >= 0; index -= 1) {
      const msg = owner.messages[index]
      if (msg.type === 'snapshot' && msg.yourToken) {
        latestOwnerToken = msg.yourToken
        break
      }
    }
    await stopServer(server)
    expect({
      playerRotated: rotatedPlayer.yourToken !== 'tok-1',
      ownerToken: latestOwnerToken,
      ownerRotated: latestOwnerToken !== 'tok-0',
    }).toEqual({ playerRotated: true, ownerToken: expect.any(String), ownerRotated: true })
  })

  it('R7B-06 房间码回退唯一且保持 4 位，不覆盖已有房间', async () => {
    const { server, url } = await startServer()
    const clientsList = await Promise.all([openClient(url), openClient(url), openClient(url)])
    const realRandom = Math.random
    const realNow = Date.now
    let ids: Array<string | null> = []
    try {
      Math.random = () => 0
      Date.now = () => 1_700_000_000_000
      const created = [] as Snapshot[]
      for (let index = 0; index < 3; index += 1) {
        const client = clientsList[index]
        const from = client.messages.length
        send(client, {
          type: 'create',
          name: `房主${index}`,
          visibility: 'open',
          token: `token-${index}`,
          version: RULES_VERSION,
        })
        const result = await waitForMessage<Snapshot>(
          client,
          (msg) => msg.type === 'snapshot' || msg.type === 'error',
          from,
        )
        created.push(result)
      }
      ids = created.map((snapshot) => (snapshot.type === 'snapshot' ? snapshot.roomId : null))
    } finally {
      Math.random = realRandom
      Date.now = realNow
    }
    let listedRooms = -1
    try {
      const lister = await openClient(url)
      const from = lister.messages.length
      send(lister, { type: 'rooms' })
      const list = await waitForMessage<Extract<ServerMessage, { type: 'room-list' }>>(
        lister,
        (msg) => msg.type === 'room-list',
        from,
      )
      listedRooms = list.rooms.length
    } catch {
      // ignore listing failure; ids already prove collision
    }
    await stopServer(server)
    expect({
      ids,
      distinct: new Set(ids).size,
      listedRooms,
      lengths: ids.map((id) => id?.length ?? 0),
    }).toEqual({
      ids: [expect.any(String), expect.any(String), expect.any(String)],
      distinct: 3,
      listedRooms: 3,
      lengths: [4, 4, 4],
    })
  })
})
