import { beforeEach, describe, expect, it, vi } from 'vitest'
import { chooseAiMove, type AiMoveTrace } from '../ai'
import { chooseAiMoveAsync } from '../aiClient'
import type { AiWorkerRequest, AiWorkerResponse } from '../aiWorkerProtocol'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { GameState, Layout, MoveRecord, PieceType, Seat } from '../types'

class FakeWorker {
  static instances: FakeWorker[] = []
  static requests: AiWorkerRequest[] = []
  onmessage: ((event: MessageEvent<AiWorkerResponse>) => void) | null = null
  onerror: (() => void) | null = null
  onmessageerror: (() => void) | null = null
  constructor() {
    FakeWorker.instances.push(this)
  }
  postMessage(request: AiWorkerRequest) {
    FakeWorker.requests.push(request)
    queueMicrotask(() => {
      this.onmessage?.({
        data: { id: request.id, move: null, elapsedMs: 0 },
      } as MessageEvent<AiWorkerResponse>)
    })
  }
  terminate() {}
}

class ManualWorker {
  static instances: ManualWorker[] = []
  static nextId = 1
  id: number
  onmessage: ((event: MessageEvent<AiWorkerResponse>) => void) | null = null
  onerror: (() => void) | null = null
  onmessageerror: (() => void) | null = null
  terminated = false
  requests: AiWorkerRequest[] = []
  constructor() {
    this.id = ManualWorker.nextId++
    ManualWorker.instances.push(this)
  }
  postMessage(request: AiWorkerRequest) {
    this.requests.push(request)
  }
  terminate() {
    this.terminated = true
  }
  emit(id: number, response: Omit<AiWorkerResponse, 'id' | 'elapsedMs'>) {
    this.onmessage?.({
      data: { id, elapsedMs: 0, ...response },
    } as MessageEvent<AiWorkerResponse>)
  }
}

const withFakeWorker = async (run: () => Promise<void>) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  Object.defineProperty(globalThis, 'Worker', { value: FakeWorker, configurable: true })
  try {
    await run()
  } finally {
    if (original) Object.defineProperty(globalThis, 'Worker', original)
    else delete (globalThis as { Worker?: unknown }).Worker
  }
}

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts: Record<Seat, Layout> = { 0: {}, 1: {}, 2: {}, 3: {} }
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

// 构造一个直接夺旗会触发夺旗验证搜索的局面，便于检查 trace 是否被更新
const flagConversionGame = (): GameState => {
  const entries: Array<[string, PieceType, Seat]> = [
    [homeNodeId(0, 0, 3), 'flag', 0],
    [homeNodeId(0, 1, 1), 'commander', 0],
    [homeNodeId(0, 0, 1), 'flag', 1],
  ]
  for (let index = 0; index < 12; index += 1) {
    entries.push([
      homeNodeId(2, Math.floor(index / 5), index % 5),
      'mine',
      2,
    ])
  }
  return stateWith(entries)
}

describe('AI 后台搜索入口', () => {
  beforeEach(() => {
    FakeWorker.instances = []
    FakeWorker.requests = []
  })

  it('Worker 不可用时回退到同步 AI 并返回合法着法', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
    Object.defineProperty(globalThis, 'Worker', { value: undefined, configurable: true })
    try {
      const game = createGame(createRandomLayouts(mulberry32(7)))
      const legal = getAllLegalMoves(game, game.turn)
      const move = await chooseAiMoveAsync(game, game.turn, 'dark', {
        difficulty: 'heuristic',
        rng: mulberry32(3),
      })
      expect(move).not.toBeNull()
      expect(legal.some((item) => item.from === move?.from && item.to === move?.to)).toBe(true)
    } finally {
      if (original) Object.defineProperty(globalThis, 'Worker', original)
      else delete (globalThis as { Worker?: unknown }).Worker
    }
  })

  it('只传 tuning 时 Worker 请求携带 tuning', async () => {
    await withFakeWorker(async () => {
      const game = createGame(createRandomLayouts(mulberry32(7)))
      const tuning = { tacticalWeight: 1.25 }
      await chooseAiMoveAsync(game, 0, 'dark', {
        difficulty: 'heuristic',
        tuning,
      })
      expect(FakeWorker.requests).toHaveLength(1)
      expect(FakeWorker.requests[0].tuning).toEqual(tuning)
    })
  })

  it('传入 rng 或 trace 时不发 Worker 请求，结果与同步调用一致且 trace 被更新', async () => {
    await withFakeWorker(async () => {
      const game = flagConversionGame()
      const asyncTrace: AiMoveTrace = { flagConversionMoves: 0 }
      const asyncMove = await chooseAiMoveAsync(game, 0, 'open', {
        difficulty: 'heuristic',
        rng: mulberry32(2),
        trace: asyncTrace,
      })
      expect(FakeWorker.requests).toHaveLength(0)
      expect(asyncTrace.flagConversionMoves).toBe(1)

      const syncTrace: AiMoveTrace = { flagConversionMoves: 0 }
      const syncMove = chooseAiMove(game, 0, 'open', {
        difficulty: 'heuristic',
        rng: mulberry32(2),
        trace: syncTrace,
      })
      expect(asyncMove).toEqual(syncMove)
      expect(asyncTrace).toEqual(syncTrace)

      const rngOnlyMove = await chooseAiMoveAsync(game, 0, 'open', {
        difficulty: 'heuristic',
        rng: mulberry32(2),
      })
      expect(FakeWorker.requests).toHaveLength(0)
      expect(rngOnlyMove).toEqual(syncMove)

      const traceOnly: AiMoveTrace = { flagConversionMoves: 0 }
      await chooseAiMoveAsync(game, 0, 'open', {
        difficulty: 'heuristic',
        trace: traceOnly,
      })
      expect(FakeWorker.requests).toHaveLength(0)
      expect(traceOnly.flagConversionMoves).toBe(1)
    })
  })

  it('records 为空数组时回退 history 压缩记录并随 Worker 请求发送', async () => {
    await withFakeWorker(async () => {
      const game = createGame(createRandomLayouts(mulberry32(11)))
      const historyRecord: MoveRecord = {
        index: 1,
        seat: 0,
        from: 'h0-4-2',
        to: 'h0-5-2',
        pieceType: 'platoonCommander',
        pieceId: 'h0-4-2',
        capturedType: null,
        capturedOwner: null,
        outcome: 'move',
        commanderDown: false,
      }
      await chooseAiMoveAsync(game, 0, 'open', {
        difficulty: 'random',
        history: [{ ...game, record: historyRecord }],
        records: [],
      })
      expect(FakeWorker.requests).toHaveLength(1)
      expect(FakeWorker.requests[0].records.map((item) => item.index)).toEqual([1])
    })
  })

  it('单请求失败立即清理同批 pending，迟到超时与旧 Worker 错误不误杀新 Worker', async () => {
    vi.useFakeTimers()
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
    Object.defineProperty(globalThis, 'Worker', { value: ManualWorker, configurable: true })
    try {
      vi.resetModules()
      ManualWorker.instances = []
      ManualWorker.nextId = 1
      const { chooseAiMoveAsync: freshChoose } = await import('../aiClient')
      const game = createGame(createRandomLayouts(mulberry32(7)))

      const pA = freshChoose(game, 0, 'open', { difficulty: 'random', timeBudgetMs: 800 })
      const pB = freshChoose(game, 0, 'open', { difficulty: 'random', timeBudgetMs: 800 })
      const worker1 = ManualWorker.instances[0]
      expect(worker1.requests).toHaveLength(2)
      let bSettled = false
      void pB.then(
        () => {
          bSettled = true
        },
        () => {
          bSettled = true
        },
      )

      // A 收到 Worker 错误响应：应终止 worker1 并立即 reject 同批 pending B
      worker1.emit(worker1.requests[0].id, { move: null, error: 'boom' })
      await pA
      await vi.advanceTimersByTimeAsync(50)
      expect(bSettled).toBe(true)
      expect(worker1.terminated).toBe(true)

      // 新请求 C 创建 worker2
      const pC = freshChoose(game, 0, 'open', { difficulty: 'random', timeBudgetMs: 800 })
      const worker2 = ManualWorker.instances[1]
      worker2.emit(worker2.requests[0].id, { move: null })
      await pC

      // 新请求 D 挂在 worker2 上，使用更长超时
      const pD = freshChoose(game, 0, 'open', { difficulty: 'random', timeBudgetMs: 10000 })
      expect(worker2.requests).toHaveLength(2)
      let dSettled = false
      void pD.then(
        () => {
          dSettled = true
        },
        () => {
          dSettled = true
        },
      )

      // 旧 worker 的迟到错误回调不得影响 worker2
      worker1.onerror?.()
      worker1.onmessageerror?.()
      // 推进到 B 原本的超时时刻（5800ms）：不应误杀 worker2 或让 D 提前 settle
      await vi.advanceTimersByTimeAsync(6000)
      expect(worker2.terminated).toBe(false)
      expect(dSettled).toBe(false)

      // 继续推进到 D 自身超时：D 正常 settle 并终止 worker2
      await vi.advanceTimersByTimeAsync(12000)
      expect(dSettled).toBe(true)
      expect(worker2.terminated).toBe(true)
    } finally {
      vi.useRealTimers()
      if (original) Object.defineProperty(globalThis, 'Worker', original)
      else delete (globalThis as { Worker?: unknown }).Worker
    }
  })

  it('Worker 超时后同步回退合法着法并终止 Worker', async () => {
    vi.useFakeTimers()
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
    Object.defineProperty(globalThis, 'Worker', { value: ManualWorker, configurable: true })
    try {
      vi.resetModules()
      ManualWorker.instances = []
      ManualWorker.nextId = 1
      const { chooseAiMoveAsync: freshChoose } = await import('../aiClient')
      const game = createGame(createRandomLayouts(mulberry32(88)))
      const pending = freshChoose(game, 0, 'dark', {
        difficulty: 'random',
        timeBudgetMs: -6000,
      })
      const worker = ManualWorker.instances[0]
      expect(worker.requests).toHaveLength(1)
      expect(worker.terminated).toBe(false)
      await vi.advanceTimersByTimeAsync(1000)
      const move = await pending
      expect(move).not.toBeNull()
      expect(getAllLegalMoves(game, 0)).toContainEqual(move)
      expect(worker.terminated).toBe(true)
    } finally {
      vi.useRealTimers()
      if (original) Object.defineProperty(globalThis, 'Worker', original)
      else delete (globalThis as { Worker?: unknown }).Worker
    }
  })

  it('负预算不再等待 1 秒宽限，立即超时回退并终止 Worker', async () => {
    vi.useFakeTimers()
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
    Object.defineProperty(globalThis, 'Worker', { value: ManualWorker, configurable: true })
    try {
      vi.resetModules()
      ManualWorker.instances = []
      ManualWorker.nextId = 1
      const { chooseAiMoveAsync: freshChoose } = await import('../aiClient')
      const game = createGame(createRandomLayouts(mulberry32(88)))
      const pending = freshChoose(game, 0, 'dark', {
        difficulty: 'random',
        timeBudgetMs: -6000,
      })
      const worker = ManualWorker.instances[0]
      expect(worker.requests).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(0)
      const move = await pending
      expect(move).not.toBeNull()
      expect(getAllLegalMoves(game, 0)).toContainEqual(move)
      expect(worker.terminated).toBe(true)
    } finally {
      vi.useRealTimers()
      if (original) Object.defineProperty(globalThis, 'Worker', original)
      else delete (globalThis as { Worker?: unknown }).Worker
    }
  })

  it('空闲后释放 Worker，下一次请求重新创建 Worker', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
    Object.defineProperty(globalThis, 'Worker', { value: ManualWorker, configurable: true })
    try {
      vi.resetModules()
      ManualWorker.instances = []
      ManualWorker.nextId = 1
      const { chooseAiMoveAsync: freshChoose } = await import('../aiClient')
      const game = createGame(createRandomLayouts(mulberry32(88)))
      const pending = freshChoose(game, 0, 'open', { difficulty: 'random', timeBudgetMs: 800 })
      const worker = ManualWorker.instances[0]
      worker.emit(worker.requests[0].id, { move: null })
      await pending
      await Promise.resolve()
      await Promise.resolve()
      expect(worker.terminated).toBe(true)

      const nextPending = freshChoose(game, 0, 'open', { difficulty: 'random', timeBudgetMs: 800 })
      expect(ManualWorker.instances).toHaveLength(2)
      const nextWorker = ManualWorker.instances[1]
      nextWorker.emit(nextWorker.requests[0].id, { move: null })
      await nextPending
    } finally {
      if (original) Object.defineProperty(globalThis, 'Worker', original)
      else delete (globalThis as { Worker?: unknown }).Worker
    }
  })
})
