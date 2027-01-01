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
  // 匿名连接按来源 IP 共享限流窗口，等待窗口自然过期，避免测试之间互相影响
  await new Promise((resolve) => setTimeout(resolve, 1050))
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

  it('同一身份断线重连后仍共享限流窗口，窗口过期后恢复', async () => {
    const token = 'rate-reconnect-token'
    const first = await openClient()
    const firstMessages: ServerMessage[] = []
    first.on('message', (raw) => firstMessages.push(JSON.parse(raw.toString()) as ServerMessage))
    first.send(
      JSON.stringify({
        type: 'create',
        name: '限流',
        visibility: 'open',
        token,
        version: RULES_VERSION,
      }),
    )
    await vi.waitFor(() => {
      expect(firstMessages.some((message) => message.type === 'snapshot')).toBe(true)
    })
    const roomId = String(
      firstMessages.findLast((message): message is Snapshot => message.type === 'snapshot')!.roomId,
    )
    // 连发聊天触发限流（12 次/秒）
    for (let index = 0; index < 13; index += 1) {
      first.send(JSON.stringify({ type: 'chat', text: `刷屏${index}` }))
    }
    await vi.waitFor(
      () => {
        expect(
          firstMessages.some(
            (message) => message.type === 'error' && message.message === '操作过于频繁，请稍后再试',
          ),
        ).toBe(true)
      },
      { timeout: 5000, interval: 10 },
    )

    const firstClosed = once(first, 'close')
    first.close()
    await firstClosed

    // 断线重连以同一令牌 join，立刻再发聊天仍被同一身份窗口限流
    const second = await openClient()
    const secondMessages: ServerMessage[] = []
    second.on('message', (raw) => secondMessages.push(JSON.parse(raw.toString()) as ServerMessage))
    second.send(
      JSON.stringify({ type: 'join', roomId, name: '限流', token, version: RULES_VERSION }),
    )
    second.send(JSON.stringify({ type: 'chat', text: '重连后立刻发言' }))
    await vi.waitFor(
      () => {
        expect(
          secondMessages.some(
            (message) => message.type === 'error' && message.message === '操作过于频繁，请稍后再试',
          ),
        ).toBe(true)
      },
      { timeout: 5000, interval: 10 },
    )

    // 窗口过期后恢复发言
    await new Promise((resolve) => setTimeout(resolve, 1100))
    second.send(JSON.stringify({ type: 'chat', text: '窗口过期后恢复' }))
    await vi.waitFor(
      () => {
        expect(
          secondMessages.some(
            (message) =>
              message.type === 'snapshot' &&
              message.chat.some((item) => item.text === '窗口过期后恢复'),
          ),
        ).toBe(true)
      },
      { timeout: 5000, interval: 10 },
    )
  })

  it('同一座位多次重连轮换令牌后仍共享限流窗口（R3B-02）', async () => {
    const frozen = Date.now()
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => frozen)
    try {
      const token = 'rate-rotate-token'
      const first = await openClient()
      const firstMessages: ServerMessage[] = []
      first.on('message', (raw) => firstMessages.push(JSON.parse(raw.toString()) as ServerMessage))
      first.send(
        JSON.stringify({
          type: 'create',
          name: '轮换',
          visibility: 'open',
          token,
          version: RULES_VERSION,
        }),
      )
      await vi.waitFor(() => {
        expect(firstMessages.some((message) => message.type === 'snapshot')).toBe(true)
      })
      const firstSnapshot = firstMessages.findLast(
        (message): message is Snapshot => message.type === 'snapshot',
      )!
      const roomId = String(firstSnapshot.roomId)
      expect(firstSnapshot.yourToken).toBe(token)

      for (let index = 0; index < 13; index += 1) {
        first.send(JSON.stringify({ type: 'chat', text: `刷屏${index}` }))
      }
      await vi.waitFor(
        () => {
          expect(
            firstMessages.some(
              (message) =>
                message.type === 'error' && message.message === '操作过于频繁，请稍后再试',
            ),
          ).toBe(true)
        },
        { timeout: 5000, interval: 10 },
      )
      const closedFirst = once(first, 'close')
      first.close()
      await closedFirst

      // 第一次重连：使用旧令牌 join，快照下发轮换后的新令牌
      const second = await openClient()
      const secondMessages: ServerMessage[] = []
      second.on('message', (raw) => secondMessages.push(JSON.parse(raw.toString()) as ServerMessage))
      second.send(
        JSON.stringify({ type: 'join', roomId, name: '轮换', token, version: RULES_VERSION }),
      )
      await vi.waitFor(
        () => {
          expect(secondMessages.some((message) => message.type === 'snapshot')).toBe(true)
        },
        { timeout: 5000, interval: 10 },
      )
      const rotatedToken = secondMessages.findLast(
        (message): message is Snapshot => message.type === 'snapshot',
      )!.yourToken
      expect(rotatedToken).toBeTruthy()
      expect(rotatedToken).not.toBe(token)
      const closedSecond = once(second, 'close')
      second.close()
      await closedSecond

      // 第二次重连：客户端使用轮换后的新令牌 join，仍在同一秒窗口内
      const third = await openClient()
      const thirdMessages: ServerMessage[] = []
      third.on('message', (raw) => thirdMessages.push(JSON.parse(raw.toString()) as ServerMessage))
      third.send(
        JSON.stringify({
          type: 'join',
          roomId,
          name: '轮换',
          token: rotatedToken,
          version: RULES_VERSION,
        }),
      )
      await vi.waitFor(
        () => {
          expect(thirdMessages.some((message) => message.type === 'snapshot')).toBe(true)
        },
        { timeout: 5000, interval: 10 },
      )
      third.send(JSON.stringify({ type: 'chat', text: '轮换令牌后绕过限流' }))
      await vi.waitFor(
        () => {
          expect(
            thirdMessages.some(
              (message) =>
                message.type === 'error' && message.message === '操作过于频繁，请稍后再试',
            ),
          ).toBe(true)
        },
        { timeout: 5000, interval: 10 },
      )
    } finally {
      spy.mockRestore()
    }
  })

  it('离房后限流身份回退匿名键，新入座玩家不被旧座位窗口限流（R4B-02）', async () => {
    const frozen = Date.now()
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => frozen)
    try {
      const leaver = await openClient()
      const leaverMessages: ServerMessage[] = []
      leaver.on('message', (raw) => leaverMessages.push(JSON.parse(raw.toString()) as ServerMessage))
      leaver.send(
        JSON.stringify({
          type: 'create',
          name: '离房者',
          visibility: 'open',
          token: 'r4b02-leaver',
          version: RULES_VERSION,
        }),
      )
      await vi.waitFor(() => {
        expect(leaverMessages.some((message) => message.type === 'snapshot')).toBe(true)
      })
      const roomId = String(
        leaverMessages.findLast((message): message is Snapshot => message.type === 'snapshot')!
          .roomId,
      )
      leaver.send(JSON.stringify({ type: 'leave' }))
      await new Promise((resolve) => setTimeout(resolve, 20))

      const newcomer = await openClient()
      const newcomerMessages: ServerMessage[] = []
      newcomer.on('message', (raw) =>
        newcomerMessages.push(JSON.parse(raw.toString()) as ServerMessage),
      )
      newcomer.send(
        JSON.stringify({
          type: 'join',
          roomId,
          name: '新玩家',
          token: 'r4b02-newcomer',
          version: RULES_VERSION,
        }),
      )
      await vi.waitFor(() => {
        expect(newcomerMessages.some((message) => message.type === 'snapshot')).toBe(true)
      })

      // 离房者在大厅刷新房间列表：修后走匿名键，与来源 IP 共享的匿名窗口最多再放行 10 次
      for (let index = 0; index < 11; index += 1) {
        leaver.send(JSON.stringify({ type: 'rooms' }))
      }
      await vi.waitFor(
        () => {
          const handled = leaverMessages.filter(
            (message) =>
              message.type === 'room-list' ||
              (message.type === 'error' && message.message === '操作过于频繁，请稍后再试'),
          )
          expect(handled.length).toBeGreaterThanOrEqual(11)
        },
        { timeout: 5000, interval: 10 },
      )

      newcomer.send(JSON.stringify({ type: 'chat', text: '新玩家第一条消息' }))
      await new Promise((resolve) => setTimeout(resolve, 80))
      const throttled = newcomerMessages.some(
        (message) =>
          message.type === 'error' && message.message === '操作过于频繁，请稍后再试',
      )
      const chatted = newcomerMessages.some(
        (message) =>
          message.type === 'snapshot' &&
          message.chat.some((item) => item.text === '新玩家第一条消息'),
      )
      expect(throttled).toBe(false)
      expect(chatted).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  it('换到空位后按新座位重算限流键，不占用旧座位窗口（R4B-02）', async () => {
    const frozen = Date.now()
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => frozen)
    try {
      const owner = await openClient()
      const mover = await openClient()
      const newcomer = await openClient()
      const queues = new Map<WebSocket, ServerMessage[]>()
      for (const ws of [owner, mover, newcomer]) {
        const queue: ServerMessage[] = []
        queues.set(ws, queue)
        ws.on('message', (raw) => queue.push(JSON.parse(raw.toString()) as ServerMessage))
      }
      const waitFor = async (ws: WebSocket, predicate: (message: ServerMessage) => boolean) => {
        await vi.waitFor(
          () => expect(queues.get(ws)!.findLast(predicate)).toBeTruthy(),
          { timeout: 5000, interval: 10 },
        )
        return queues.get(ws)!.findLast(predicate)!
      }

      owner.send(
        JSON.stringify({
          type: 'create',
          name: '房主',
          visibility: 'open',
          token: 'r4b02-swap-owner',
          version: RULES_VERSION,
        }),
      )
      const roomId = String(
        ((await waitFor(owner, (message) => message.type === 'snapshot')) as Snapshot).roomId,
      )
      mover.send(
        JSON.stringify({
          type: 'join',
          roomId,
          name: '换位者',
          token: 'r4b02-swap-mover',
          version: RULES_VERSION,
        }),
      )
      await waitFor(mover, (message) => message.type === 'snapshot')
      mover.send(JSON.stringify({ type: 'swap-request', targetSeat: 2 }))
      await waitFor(
        mover,
        (message) => message.type === 'snapshot' && message.seats[2]?.name === '换位者',
      )

      // 换位者离开 1 号位后，新玩家补进 1 号位
      newcomer.send(
        JSON.stringify({
          type: 'join',
          roomId,
          name: '补位者',
          token: 'r4b02-swap-newcomer',
          version: RULES_VERSION,
        }),
      )
      await waitFor(newcomer, (message) => message.type === 'snapshot')

      // 换位者连发 11 次聊天：修后计在新座位 2 号位窗口，旧座位 1 号位仅剩换位请求 1 次
      for (let index = 0; index < 11; index += 1) {
        mover.send(JSON.stringify({ type: 'chat', text: `换位刷屏${index}` }))
      }
      await vi.waitFor(
        () => {
          const latest = queues
            .get(mover)!
            .findLast((message): message is Snapshot => message.type === 'snapshot')
          expect(latest?.chat.filter((item) => item.text.startsWith('换位刷屏')).length).toBe(11)
        },
        { timeout: 5000, interval: 10 },
      )

      newcomer.send(JSON.stringify({ type: 'chat', text: '补位者第一条消息' }))
      await new Promise((resolve) => setTimeout(resolve, 80))
      const throttled = queues
        .get(newcomer)!
        .some(
          (message) =>
            message.type === 'error' && message.message === '操作过于频繁，请稍后再试',
        )
      const chatted = queues
        .get(newcomer)!
        .some(
          (message) =>
            message.type === 'snapshot' &&
            message.chat.some((item) => item.text === '补位者第一条消息'),
        )
      expect(throttled).toBe(false)
      expect(chatted).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  it('同一旁观令牌旁观两个房间，关闭一房连接不影响另一房在线状态（R3B-03）', async () => {
    const ownerA = await openClient()
    const ownerB = await openClient()
    const specA = await openClient()
    const specB = await openClient()
    const queues = new Map<WebSocket, ServerMessage[]>()
    for (const ws of [ownerA, ownerB, specA, specB]) {
      const queue: ServerMessage[] = []
      queues.set(ws, queue)
      ws.on('message', (raw) => queue.push(JSON.parse(raw.toString()) as ServerMessage))
    }
    const waitForSnapshot = async (ws: WebSocket, predicate: (snapshot: Snapshot) => boolean) => {
      await vi.waitFor(
        () => {
          const matched = queues
            .get(ws)!
            .findLast((message): message is Snapshot => message.type === 'snapshot' && predicate(message))
          expect(matched).toBeTruthy()
        },
        { timeout: 5000, interval: 10 },
      )
      return queues
        .get(ws)!
        .findLast((message): message is Snapshot => message.type === 'snapshot' && predicate(message))!
    }

    ownerA.send(
      JSON.stringify({ type: 'create', name: '房主甲', visibility: 'open', token: 'spec-owner-a', version: RULES_VERSION }),
    )
    ownerB.send(
      JSON.stringify({ type: 'create', name: '房主乙', visibility: 'open', token: 'spec-owner-b', version: RULES_VERSION }),
    )
    const roomA = String((await waitForSnapshot(ownerA, () => true)).roomId)
    const roomB = String((await waitForSnapshot(ownerB, () => true)).roomId)
    expect(roomA).not.toBe(roomB)

    const specToken = 'shared-spec-two-rooms'
    specA.send(
      JSON.stringify({
        type: 'join',
        roomId: roomA,
        name: '观棋',
        token: specToken,
        spectate: true,
        version: RULES_VERSION,
      }),
    )
    await waitForSnapshot(ownerA, (snapshot) => snapshot.spectators[0]?.connected === true)
    specB.send(
      JSON.stringify({
        type: 'join',
        roomId: roomB,
        name: '观棋',
        token: specToken,
        spectate: true,
        version: RULES_VERSION,
      }),
    )
    await waitForSnapshot(ownerB, (snapshot) => snapshot.spectators[0]?.connected === true)

    const closed = once(specA, 'close')
    specA.close()
    await closed
    const latestA = await waitForSnapshot(
      ownerA,
      (snapshot) => snapshot.spectators[0]?.connected === false,
    )
    expect(latestA.spectators[0]?.connected).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 50))
    const latestB = queues
      .get(ownerB)!
      .findLast((message): message is Snapshot => message.type === 'snapshot')!
    expect(latestB.spectators[0]?.connected).toBe(true)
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

  it('同一连接同房换令牌重入复用原座位且不产生幽灵占位（SRV-02 / F-2）', async () => {
    const a = await openClient()
    const b = await openClient()
    const queues = new Map<WebSocket, ServerMessage[]>()
    for (const ws of [a, b]) {
      const queue: ServerMessage[] = []
      queues.set(ws, queue)
      ws.on('message', (raw) => queue.push(JSON.parse(raw.toString()) as ServerMessage))
    }
    const waitFor = async (ws: WebSocket, predicate: (message: ServerMessage) => boolean) => {
      await vi.waitFor(
        () => expect(queues.get(ws)!.findLast(predicate)).toBeTruthy(),
        { timeout: 5000, interval: 10 },
      )
      return queues.get(ws)!.findLast(predicate)!
    }

    a.send(
      JSON.stringify({ type: 'create', name: '甲', visibility: 'open', token: 'ghost-a', version: RULES_VERSION }),
    )
    const roomId = String(
      ((await waitFor(a, (m) => m.type === 'snapshot')) as Snapshot).roomId,
    )
    b.send(
      JSON.stringify({ type: 'join', roomId, name: '乙', token: 'ghost-b', version: RULES_VERSION }),
    )
    await waitFor(b, (m) => m.type === 'snapshot' && m.roomId === roomId)

    // 同一连接用新令牌再次加入同房：复用原 0 号位且旧令牌失效，不跳到空位也不留幽灵占位
    a.send(
      JSON.stringify({ type: 'join', roomId, name: '甲新', token: 'ghost-a-2', version: RULES_VERSION }),
    )
    await vi.waitFor(
      () => {
        const latest = queues.get(a)!.findLast((m) => m.type === 'snapshot') as Snapshot | undefined
        expect(latest?.seats[0]?.name).toBe('甲新')
        expect(latest?.seats[2]).toBeNull()
      },
      { timeout: 5000, interval: 10 },
    )
    const snapshotA = queues.get(a)!.findLast((m) => m.type === 'snapshot') as Snapshot
    expect(snapshotA.seats.filter((seat) => seat !== null)).toHaveLength(2)
    expect(snapshotA.seats[0]?.name).toBe('甲新')
    expect(snapshotA.seats[1]?.name).toBe('乙')
    expect(snapshotA.seats[2]).toBeNull()

    a.send(JSON.stringify({ type: 'rooms' }))
    const list = (await receive(a)) as { rooms: Array<{ id: string; players: number }> }
    expect(list.rooms.find((room) => room.id === roomId)?.players).toBe(2)
  })

  it('单连接反复 create 受来源 IP 建房限流约束，13 次起被拒（M-1）', async () => {
    const ws = await openClient()
    const messages: ServerMessage[] = []
    ws.on('message', (raw) => messages.push(JSON.parse(raw.toString()) as ServerMessage))
    for (let index = 0; index < 15; index += 1) {
      ws.send(
        JSON.stringify({
          type: 'create',
          name: `批量${index}`,
          visibility: 'open',
          token: `mass-create-${index}`,
          version: RULES_VERSION,
        }),
      )
    }
    await vi.waitFor(
      () => {
        expect(messages.filter((message) => message.type === 'snapshot').length).toBe(12)
        expect(
          messages.filter(
            (message) =>
              message.type === 'error' && message.message === '操作过于频繁，请稍后再试',
          ).length,
        ).toBe(3)
      },
      { timeout: 10000, interval: 10 },
    )
  })

  it('同来源 IP 多连接匿名请求各自使用连接窗口，不被其他连接误限流（L-1）', async () => {
    const connections = await Promise.all(Array.from({ length: 16 }, () => openClient()))
    const results = await Promise.all(
      connections.map(
        (ws, index) =>
          new Promise<string>((resolve) => {
            ws.once('message', (raw) => {
              const message = JSON.parse(raw.toString()) as ServerMessage
              resolve(message.type === 'error' ? message.message : message.type)
            })
            ws.send(
              JSON.stringify({
                type: 'join',
                roomId: 'NOPE',
                name: `并发${index}`,
                token: `ip-window-${index}`,
                version: RULES_VERSION,
              }),
            )
          }),
      ),
    )
    expect(results.every((result) => result === '房间不存在或已经关闭')).toBe(true)
  })

  it('满员房间同一连接换新令牌可复用原座位，不返回房间已满（低危观察 1）', async () => {
    const clients = await Promise.all([0, 1, 2, 3].map(() => openClient()))
    const queues = new Map<WebSocket, ServerMessage[]>()
    for (const ws of clients) {
      const queue: ServerMessage[] = []
      queues.set(ws, queue)
      ws.on('message', (raw) => queue.push(JSON.parse(raw.toString()) as ServerMessage))
    }
    const waitFor = async (ws: WebSocket, predicate: (message: ServerMessage) => boolean) => {
      await vi.waitFor(
        () => expect(queues.get(ws)!.findLast(predicate)).toBeTruthy(),
        { timeout: 5000, interval: 10 },
      )
      return queues.get(ws)!.findLast(predicate)!
    }

    clients[0].send(
      JSON.stringify({ type: 'create', name: '甲', visibility: 'open', token: 'full-a', version: RULES_VERSION }),
    )
    const roomId = String(
      ((await waitFor(clients[0], (m) => m.type === 'snapshot')) as Snapshot).roomId,
    )
    for (let index = 1; index < 4; index += 1) {
      clients[index].send(
        JSON.stringify({
          type: 'join',
          roomId,
          name: `玩家${index}`,
          token: `full-${index}`,
          version: RULES_VERSION,
        }),
      )
      await waitFor(clients[index], (m) => m.type === 'snapshot' && m.roomId === roomId)
    }
    await waitFor(
      clients[0],
      (m) => m.type === 'snapshot' && m.seats.every((seat) => seat !== null),
    )

    clients[0].send(
      JSON.stringify({ type: 'join', roomId, name: '甲', token: 'full-a-2', version: RULES_VERSION }),
    )
    await vi.waitFor(
      () => {
        expect(queues.get(clients[0])!.some((m) => m.type === 'error' && m.message === '房间已满')).toBe(false)
        const latest = queues.get(clients[0])!.findLast((m) => m.type === 'snapshot') as Snapshot | undefined
        expect(latest?.seats.every((seat) => seat !== null)).toBe(true)
        expect(latest?.seats[0]?.name).toBe('甲')
      },
      { timeout: 5000, interval: 10 },
    )
    // 换令牌后仍可正常聊天，说明新令牌已接管原座位
    clients[0].send(JSON.stringify({ type: 'chat', text: '换令牌后仍可发言' }))
    const latestChat = (await waitFor(
      clients[0],
      (m) => m.type === 'snapshot' && m.chat.some((item) => item.text === '换令牌后仍可发言'),
    )) as Snapshot
    expect(latestChat.seats.filter((seat) => seat !== null)).toHaveLength(4)
  })

  it('同一连接同房换旁观令牌重入先释放旧旁观槽位（SRV-02）', async () => {
    const owner = await openClient()
    const spec = await openClient()
    const ownerQueue: ServerMessage[] = []
    owner.on('message', (raw) => ownerQueue.push(JSON.parse(raw.toString()) as ServerMessage))
    const waitOwner = async (predicate: (s: Snapshot) => boolean) => {
      await vi.waitFor(
        () => {
          const latest = ownerQueue.findLast((m) => m.type === 'snapshot') as Snapshot | undefined
          expect(latest && predicate(latest)).toBe(true)
        },
        { timeout: 5000, interval: 10 },
      )
    }
    owner.send(
      JSON.stringify({ type: 'create', name: '房主', visibility: 'open', token: 'spec-host', version: RULES_VERSION }),
    )
    await waitOwner(() => true)
    const roomId = ownerQueue.findLast((m) => m.type === 'snapshot')!.roomId

    spec.send(
      JSON.stringify({ type: 'join', roomId, name: '旁观', token: 'spec-old', spectate: true, version: RULES_VERSION }),
    )
    await waitOwner((snapshot) => snapshot.spectators.length === 1)
    // 换令牌再次旁观：旧旁观槽位被释放，不会留下离线幽灵
    spec.send(
      JSON.stringify({ type: 'join', roomId, name: '旁观', token: 'spec-new', spectate: true, version: RULES_VERSION }),
    )
    await waitOwner((snapshot) => snapshot.spectators.length === 1 && snapshot.spectators[0]?.connected === true)
    const snapshot = ownerQueue.findLast((m) => m.type === 'snapshot') as Snapshot
    expect(snapshot.spectators).toHaveLength(1)
    expect(snapshot.spectators[0]?.name).toBe('旁观')
  })

  it('失败请求不占用 actionId，同 id 重试合法请求会执行（SRV-11）', async () => {
    const ws = await openClient()
    const queue: ServerMessage[] = []
    ws.on('message', (raw) => queue.push(JSON.parse(raw.toString()) as ServerMessage))
    const waitFor = async (predicate: (message: ServerMessage) => boolean) => {
      await vi.waitFor(
        () => expect(queue.findLast(predicate)).toBeTruthy(),
        { timeout: 5000, interval: 10 },
      )
      return queue.findLast(predicate)!
    }

    ws.send(
      JSON.stringify({ type: 'create', name: '甲', visibility: 'open', token: 'retry-host', version: RULES_VERSION }),
    )
    await waitFor((m) => m.type === 'snapshot')

    // 非法布阵先失败一次，占用同一 actionId
    ws.send(JSON.stringify({ type: 'layout', layout: {}, actionId: 'retry-1' }))
    await waitFor((m) => m.type === 'error')
    // 同一 actionId 重试合法布阵：必须被正常执行，而不是静默返回旧快照
    const layouts = createRandomLayouts()
    ws.send(JSON.stringify({ type: 'layout', layout: layouts[0], actionId: 'retry-1' }))
    const snapshot = (await waitFor(
      (m) => m.type === 'snapshot' && m.confirmed[0] === true,
    )) as Snapshot
    expect(snapshot.confirmed[0]).toBe(true)
  })

  it('共享旁观令牌的多条连接全部断开才标记离线（SRV-08）', async () => {
    const owner = await openClient()
    const c1 = await openClient()
    const c2 = await openClient()
    const ownerQueue: ServerMessage[] = []
    owner.on('message', (raw) => ownerQueue.push(JSON.parse(raw.toString()) as ServerMessage))
    const waitForOwner = async (predicate: (message: Snapshot) => boolean) => {
      await vi.waitFor(
        () => {
          const matched = ownerQueue.some((m) => m.type === 'snapshot' && predicate(m as Snapshot))
          expect(matched).toBe(true)
        },
        { timeout: 5000, interval: 10 },
      )
      return ownerQueue.findLast((m) => m.type === 'snapshot') as Snapshot
    }

    owner.send(
      JSON.stringify({ type: 'create', name: '房主', visibility: 'open', token: 'spec-host', version: RULES_VERSION }),
    )
    const roomId = String((await waitForOwner(() => true)).roomId)
    for (const client of [c1, c2]) {
      client.send(
        JSON.stringify({
          type: 'join',
          roomId,
          name: '共享观',
          token: 'shared-spec',
          spectate: true,
          version: RULES_VERSION,
        }),
      )
    }
    await waitForOwner((snapshot) => snapshot.spectators.length === 1)

    // 关闭第一条连接：第二条仍持有该旁观身份，不能误判离线
    const c1Closed = once(c1, 'close')
    c1.close()
    await c1Closed
    const afterFirst = await waitForOwner((snapshot) => snapshot.spectators[0]?.connected === true)
    expect(afterFirst.spectators[0]?.connected).toBe(true)

    // 第二条连接关闭后才标记离线
    const c2Closed = once(c2, 'close')
    c2.close()
    await c2Closed
    await vi.waitFor(
      () => {
        const latest = ownerQueue.findLast((m) => m.type === 'snapshot') as Snapshot | undefined
        expect(latest?.spectators[0]?.connected).toBe(false)
      },
      { timeout: 5000, interval: 10 },
    )
  })

  it('共用旁观令牌一页 leave 后另一标签页仍保留旁观身份并可聊天（R4B-03）', async () => {
    const owner = await openClient()
    const specA = await openClient()
    const specB = await openClient()
    const ownerQueue: ServerMessage[] = []
    const specBQueue: ServerMessage[] = []
    owner.on('message', (raw) => ownerQueue.push(JSON.parse(raw.toString()) as ServerMessage))
    specB.on('message', (raw) => specBQueue.push(JSON.parse(raw.toString()) as ServerMessage))
    owner.send(
      JSON.stringify({
        type: 'create',
        name: '房主',
        visibility: 'open',
        token: 'r4b03-owner',
        version: RULES_VERSION,
      }),
    )
    await vi.waitFor(() => {
      expect(ownerQueue.some((message) => message.type === 'snapshot')).toBe(true)
    })
    const roomId = String(
      ownerQueue.findLast((message): message is Snapshot => message.type === 'snapshot')!.roomId,
    )
    const specToken = 'r4b03-shared-spec'
    for (const ws of [specA, specB]) {
      ws.send(
        JSON.stringify({
          type: 'join',
          roomId,
          name: '共享观',
          token: specToken,
          spectate: true,
          version: RULES_VERSION,
        }),
      )
      await vi.waitFor(
        () => {
          const latest = ownerQueue.findLast(
            (message): message is Snapshot => message.type === 'snapshot',
          )
          expect(latest?.spectators.some((slot) => slot.name === '共享观')).toBe(true)
        },
        { timeout: 5000, interval: 10 },
      )
    }
    await vi.waitFor(() => {
      expect(specBQueue.some((message) => message.type === 'snapshot')).toBe(true)
    })

    specA.send(JSON.stringify({ type: 'leave' }))
    await new Promise((resolve) => setTimeout(resolve, 40))
    const ownerLatest = ownerQueue.findLast(
      (message): message is Snapshot => message.type === 'snapshot',
    )!
    expect(
      ownerLatest.spectators.some((slot) => slot.name === '共享观' && slot.connected),
    ).toBe(true)

    specB.send(JSON.stringify({ type: 'chat', text: '标签页B仍在旁观' }))
    await vi.waitFor(
      () => {
        const latest = specBQueue.findLast(
          (message): message is Snapshot => message.type === 'snapshot',
        )
        expect(latest?.chat.some((item) => item.text === '标签页B仍在旁观')).toBe(true)
      },
      { timeout: 5000, interval: 10 },
    )
    expect(
      specBQueue.some(
        (message) => message.type === 'error' && message.message === '你不在房间中',
      ),
    ).toBe(false)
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
