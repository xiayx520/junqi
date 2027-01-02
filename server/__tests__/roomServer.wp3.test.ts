import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { createRandomLayouts } from '../../src/game/setup'
import { RULES_VERSION, type ServerMessage, type Snapshot } from '../../src/net/protocol'
import { importRatings } from '../room'
import { parseClientMessage } from '../messageValidation'
import { attachJunqiServer, generateGuestToken } from '../roomServer'

interface TestClient {
  ws: WebSocket
  messages: ServerMessage[]
}

const servers = new Set<HttpServer>()
const clients = new Set<WebSocket>()
const tempDirs: string[] = []

const startServer = async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'junqi-wp3-'))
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

const waitForSnapshot = (client: TestClient, predicate: (snap: Snapshot) => boolean, from = 0) =>
  waitFor<Snapshot>(
    client,
    (msg) => msg.type === 'snapshot' && predicate(msg),
    from,
  )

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
  vi.restoreAllMocks()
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

describe('第六轮 WP3 服务端协议回归（#1–#4）', () => {
  it('server#1: end 阶段非对位双人可换位进入下一局布阵，play 阶段仍禁止换位', async () => {
    const { server, url } = await startServer()
    const owner = await openClient(url)
    const created = await createRoom(owner, '主', 'd0')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId

    const p2 = await openClient(url)
    await joinRoom(p2, roomId, '对', 'd1')
    const swapFrom = p2.messages.length
    send(p2, { type: 'swap-request', targetSeat: 2 })
    await waitForSnapshot(owner, (snap) => snap.seats[2]?.name === '对', swapFrom)

    const layouts = createRandomLayouts()
    const from = owner.messages.length
    send(owner, { type: 'layout', layout: layouts[0] })
    await waitForSnapshot(owner, (snap) => snap.confirmed[0] === true, from)
    send(p2, { type: 'layout', layout: layouts[2] })
    await waitForSnapshot(owner, (snap) => snap.status === 'play', from)
    expect(latestSnapshot(owner).duel).toBe(true)

    // 2 号位逃跑 → 对局结束并释放 2 号位；新玩家补位只能落在 1 号位
    const endFrom = owner.messages.length
    send(p2, { type: 'leave' })
    await waitForSnapshot(owner, (snap) => snap.status === 'end', endFrom)
    const p3 = await openClient(url)
    const joined = await joinRoom(p3, roomId, '新', 'd3')
    expect(joined.type).toBe('snapshot')
    expect(joined.you).toBe(1)
    expect(latestSnapshot(owner).seats.map((slot) => slot?.name ?? null)).toEqual([
      '主',
      '新',
      null,
      null,
    ])

    owner.messages.length = 0
    send(owner, { type: 'restart' })
    send(p3, { type: 'restart' })
    await waitForSnapshot(owner, (snap) => snap.logs.some((line) => line.includes('等待其他玩家加入或换位')))
    expect(latestSnapshot(owner).status).toBe('end')
    expect(latestSnapshot(owner).restartVotes).toMatchObject({ 0: true, 1: true })

    // 修复前：end 阶段的 swap-request 返回「只能在对局开始前换位」
    const swapEndFrom = owner.messages.length
    send(p3, { type: 'swap-request', targetSeat: 2 })
    const afterSwap = await waitForSnapshot(
      owner,
      (snap) => snap.seats[2]?.name === '新',
      swapEndFrom,
    )
    expect(afterSwap.status).toBe('setup')
    expect(afterSwap.seats.map((slot) => slot?.name ?? null)).toEqual(['主', null, '新', null])
    expect(afterSwap.restartVotes).toEqual({ 0: false, 1: false, 2: false, 3: false })
    expect(p3.messages.slice(swapEndFrom).some((msg) => msg.type === 'error')).toBe(false)
    expect(latestSnapshot(p3).you).toBe(2)

    // 换位后双方提交布阵即可开启下一局
    const nextLayouts = createRandomLayouts()
    const playFrom = owner.messages.length
    send(owner, { type: 'layout', layout: nextLayouts[0] })
    await waitForSnapshot(owner, (snap) => snap.confirmed[0] === true, playFrom)
    send(p3, { type: 'layout', layout: nextLayouts[2] })
    const nextPlay = await waitForSnapshot(owner, (snap) => snap.status === 'play', playFrom)
    expect(nextPlay.duel).toBe(true)
    expect(nextPlay.matchParticipants?.map((item) => item.seat)).toEqual([0, 2])

    // 对局进行中仍禁止换位
    const playSwapFrom = p3.messages.length
    send(p3, { type: 'swap-request', targetSeat: 3 })
    const playSwap = await waitFor<Snapshot | Extract<ServerMessage, { type: 'error' }>>(
      p3,
      (msg) => msg.type === 'error' || msg.type === 'snapshot',
      playSwapFrom,
    )
    expect(playSwap).toMatchObject({ type: 'error', message: '只能在对局开始前换位' })
    await stopServer(server)
  })

  it('server#1: end 阶段占用座位互swap保留 restartVotes/replaying 并可继续调整到对位', async () => {
    const { server, url } = await startServer()
    const owner = await openClient(url)
    const created = await createRoom(owner, '主', 'e0')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId
    const p2 = await openClient(url)
    await joinRoom(p2, roomId, '对', 'e1')
    const swapFrom = p2.messages.length
    send(p2, { type: 'swap-request', targetSeat: 2 })
    await waitForSnapshot(owner, (snap) => snap.seats[2]?.name === '对', swapFrom)

    const layouts = createRandomLayouts()
    const readyFrom = owner.messages.length
    send(owner, { type: 'layout', layout: layouts[0] })
    await waitForSnapshot(owner, (snap) => snap.confirmed[0] === true, readyFrom)
    send(p2, { type: 'layout', layout: layouts[2] })
    await waitForSnapshot(owner, (snap) => snap.status === 'play', readyFrom)
    const endFrom = owner.messages.length
    send(p2, { type: 'leave' })
    await waitForSnapshot(owner, (snap) => snap.status === 'end', endFrom)
    const p3 = await openClient(url)
    const joined = await joinRoom(p3, roomId, '新', 'e3')
    expect(joined.you).toBe(1)

    owner.messages.length = 0
    p3.messages.length = 0
    send(owner, { type: 'restart' })
    send(p3, { type: 'restart' })
    await waitForSnapshot(owner, (snap) => snap.logs.some((line) => line.includes('等待其他玩家加入或换位')))
    send(owner, { type: 'replay-status', active: true })
    await waitForSnapshot(owner, (snap) => snap.seats[0]?.replaying === true)

    // 0/1 非对位：请求互换并接受，投票与复盘状态应跟随玩家迁移到新座位
    const reqFrom = p3.messages.length
    send(owner, { type: 'swap-request', targetSeat: 1 })
    await waitForSnapshot(p3, (snap) => snap.swapRequest !== null, reqFrom)
    const acceptFrom = owner.messages.length
    send(p3, { type: 'swap-response', accept: true })
    const swapped = await waitForSnapshot(
      owner,
      (snap) => snap.seats[0]?.name === '新' && snap.seats[1]?.name === '主',
      acceptFrom,
    )
    expect(swapped.status).toBe('end')
    expect(swapped.restartVotes).toMatchObject({ 0: true, 1: true })
    expect(swapped.seats[0]?.replaying).toBe(false)
    expect(swapped.seats[1]?.replaying).toBe(true)
    expect(owner.messages.slice(acceptFrom).some((msg) => msg.type === 'error')).toBe(false)

    // 换位到空位 2 后形成 0/2 对位并自动进入布阵
    const moveFrom = owner.messages.length
    send(owner, { type: 'swap-request', targetSeat: 2 })
    const setup = await waitForSnapshot(owner, (snap) => snap.status === 'setup', moveFrom)
    expect(setup.seats.map((slot) => slot?.name ?? null)).toEqual(['新', null, '主', null])
    expect(setup.restartVotes).toEqual({ 0: false, 1: false, 2: false, 3: false })
    await stopServer(server)
  })

  it('server#2: 同令牌玩家+旁观双标签页，开局轮换后旁观快照不回写旧令牌且旁观仍可发言', async () => {
    const { server, url } = await startServer()
    const shared = 'shared-browser-token'
    const owner = await openClient(url)
    const created = await createRoom(owner, '玩家甲', shared)
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId

    const spec = await openClient(url)
    const spectated = await joinRoom(spec, roomId, '旁观乙', shared, true)
    expect(spectated.type).toBe('snapshot')
    expect(spectated.you).toBeNull()
    // 旁观快照绝不下发会污染共享座位凭证的旧令牌
    expect(spectated.yourToken).toBeNull()
    expect(spectated.spectators).toEqual([])

    const p2 = await openClient(url)
    await joinRoom(p2, roomId, '玩家丙', 'device-c-token')
    const swapFrom = owner.messages.length
    send(p2, { type: 'swap-request', targetSeat: 2 })
    await waitForSnapshot(owner, (snap) => snap.seats[2]?.name === '玩家丙', swapFrom)

    const layouts = createRandomLayouts()
    const playFrom = owner.messages.length
    spec.messages.length = 0
    send(owner, { type: 'layout', layout: layouts[0] })
    await waitForSnapshot(owner, (snap) => snap.confirmed[0] === true, playFrom)
    send(p2, { type: 'layout', layout: layouts[2] })
    const ownerPlay = await waitForSnapshot(owner, (snap) => snap.status === 'play', playFrom)
    const specPlay = await waitForSnapshot(spec, (snap) => snap.status === 'play')
    expect(ownerPlay.yourToken).toBeTruthy()
    expect(ownerPlay.yourToken).not.toBe(shared)
    expect(specPlay.you).toBeNull()
    expect(specPlay.yourToken).toBeNull()

    // 后续广播：玩家始终收到轮换新令牌，旁观始终为 null，共享 localStorage 不会被写回旧令牌
    spec.messages.length = 0
    send(p2, { type: 'chat', text: '开局后消息' })
    const ownerAfter = await waitForSnapshot(owner, (snap) => snap.chat.some((c) => c.text === '开局后消息'))
    const specAfter = await waitForSnapshot(spec, (snap) => snap.chat.some((c) => c.text === '开局后消息'))
    expect(ownerAfter.yourToken).toBe(ownerPlay.yourToken)
    expect(specAfter.yourToken).toBeNull()

    // 轮换后旁观标签页仍能以旁观身份发言
    const chatFrom = owner.messages.length
    send(spec, { type: 'chat', text: '旁观者在轮换后发言' })
    const chatSnap = await waitForSnapshot(owner, (snap) => snap.chat.some((c) => c.text === '旁观者在轮换后发言'), chatFrom)
    expect(chatSnap.chat.findLast((c) => c.text === '旁观者在轮换后发言')).toMatchObject({
      seat: null,
      name: '旁观乙',
    })
    expect(spec.messages.some((msg) => msg.type === 'error')).toBe(false)

    // 玩家用客户端持久化的最新令牌刷新重连，回到原座位
    const refreshed = await openClient(url)
    const refreshSnap = await joinRoom(refreshed, roomId, '玩家甲', ownerAfter.yourToken!)
    expect(refreshSnap.type).toBe('snapshot')
    expect(refreshSnap.you).toBe(0)
    await stopServer(server)
  })

  it('server#2: 独立令牌的多标签旁观仍保留自身 yourToken 且能聊天', async () => {
    const { server, url } = await startServer()
    const owner = await openClient(url)
    const created = await createRoom(owner, '甲', 'spec-owner')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId

    const specA = await openClient(url)
    const specB = await openClient(url)
    const first = await joinRoom(specA, roomId, '观A', 'own-spec-token', true)
    expect(first.type).toBe('snapshot')
    expect(first.yourToken).toBe('own-spec-token')
    const second = await joinRoom(specB, roomId, '观B', 'own-spec-token', true)
    expect(second.type).toBe('snapshot')
    expect(second.yourToken).toBe('own-spec-token')
    expect(second.spectators).toEqual([{ name: '观B', connected: true }])

    const chatFrom = owner.messages.length
    send(specB, { type: 'chat', text: '旁观多标签发言' })
    const snap = await waitForSnapshot(owner, (s) => s.chat.some((c) => c.text === '旁观多标签发言'), chatFrom)
    expect(snap.chat.findLast((c) => c.text === '旁观多标签发言')).toMatchObject({
      seat: null,
      name: '观B',
    })
    await stopServer(server)
  })

  it('server#3: 已绑定身份 7×10 房内消息不被来源 IP 60/s 窗口误伤，未绑定连接仍受限流', async () => {
    const { server, url } = await startServer()
    const fixed = 1_800_000_000_000
    const spy = vi.spyOn(Date, 'now').mockReturnValue(fixed)
    const owner = await openClient(url)
    const created = await createRoom(owner, 'P0', 'ip-t0')
    expect(created.type).toBe('snapshot')
    const roomId = created.roomId

    const players = [owner]
    for (let seat = 1; seat < 4; seat += 1) {
      const p = await openClient(url)
      await joinRoom(p, roomId, `P${seat}`, `ip-t${seat}`)
      players.push(p)
    }
    const spectators = []
    for (let i = 0; i < 3; i += 1) {
      const s = await openClient(url)
      await joinRoom(s, roomId, `观${i}`, `ip-s${i}`, true)
      spectators.push(s)
    }
    const all = [...players, ...spectators]
    for (const client of all) client.messages.length = 0

    // 每个身份 10 条（< 身份窗口 12/s），合计 70 条（> IP 总窗口 60/s）
    for (const [idx, client] of all.entries()) {
      for (let k = 0; k < 10; k += 1) {
        send(client, { type: 'chat', text: `bound-${idx}-${k}` })
      }
    }
    await vi.waitFor(
      () => {
        expect(latestSnapshot(owner).chat.filter((c) => c.text.startsWith('bound-'))).toHaveLength(70)
      },
      { timeout: 5000, interval: 10 },
    )
    expect(all.flatMap((c) => c.messages).filter((m) => m.type === 'error')).toEqual([])

    // 未绑定连接仍受 IP 总窗口与匿名键窗口保护
    const anonymous = await openClient(url)
    for (let index = 0; index < 60; index += 1) {
      send(anonymous, { type: 'rooms' })
    }
    await vi.waitFor(
      () => expect(anonymous.messages.length).toBe(60),
      { timeout: 5000, interval: 10 },
    )
    const errors = anonymous.messages.filter(
      (m) => m.type === 'error' && m.message === '操作过于频繁，请稍后再试',
    )
    expect(errors.length).toBeGreaterThan(0)
    expect(anonymous.messages.filter((m) => m.type === 'room-list')).toHaveLength(12)
    spy.mockRestore()
    await stopServer(server)
  })

  it('server#4: create 拒绝空白 token 且 guest 回退令牌同毫秒不碰撞', async () => {
    expect(parseClientMessage(JSON.stringify({
      type: 'create', name: '甲', visibility: 'open', token: '', version: RULES_VERSION,
    }))).toBeNull()
    expect(parseClientMessage(JSON.stringify({
      type: 'create', name: '甲', visibility: 'open', token: '   ', version: RULES_VERSION,
    }))).toBeNull()
    expect(parseClientMessage(JSON.stringify({
      type: 'create', name: '甲', visibility: 'open', token: 'valid-token', version: RULES_VERSION,
    }))).toMatchObject({ type: 'create', token: 'valid-token' })

    const fixed = 1_800_000_000_000
    const spy = vi.spyOn(Date, 'now').mockReturnValue(fixed)
    try {
      const tokens = Array.from({ length: 20 }, generateGuestToken)
      expect(new Set(tokens).size).toBe(tokens.length)
      expect(tokens.every((t) => /^guest-/.test(t) && t.length <= 64)).toBe(true)
    } finally {
      spy.mockRestore()
    }

    const { server, url } = await startServer()
    const c1 = await openClient(url)
    const c2 = await openClient(url)
    const c3 = await openClient(url)
    const emptyFrom = c1.messages.length
    send(c1, { type: 'create', name: '甲', visibility: 'open', token: '', version: RULES_VERSION })
    send(c2, { type: 'create', name: '乙', visibility: 'open', token: '   ', version: RULES_VERSION })
    await waitFor(c1, (msg) => msg.type === 'error', emptyFrom)
    await waitFor(c2, (msg) => msg.type === 'error', 0)
    expect(c1.messages.filter((msg) => msg.type === 'snapshot')).toEqual([])
    expect(c2.messages.filter((msg) => msg.type === 'snapshot')).toEqual([])

    // 合法 token 的建房与加入流程不受影响
    const ok = await createRoom(c3, '合法', 'normal-token')
    expect(ok.type).toBe('snapshot')
    expect(ok.yourToken).toBe('normal-token')
    const c4 = await openClient(url)
    const joined = await joinRoom(c4, ok.roomId, '乙', 'normal-token-2')
    expect(joined.type).toBe('snapshot')
    expect(joined.you).toBe(1)
    await stopServer(server)
  })
})
