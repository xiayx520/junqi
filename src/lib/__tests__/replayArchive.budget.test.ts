import { describe, expect, it, vi } from 'vitest'
import { nodesById } from '../../game/board'
import { MAX_REPLAY_EVENTS, type ReplayEvent } from '../../game/replayAnalysis'
import { mulberry32 } from '../../game/setup'
import type { GameState } from '../../game/types'
import {
  ARCHIVE_BYTE_BUDGET,
  AUTOSAVE_BYTE_RESERVE,
  estimateEntryBytes,
  normalizeArchivedReplays,
  pruneArchiveByBudget,
  type ArchivedReplay,
} from '../replayArchive'

const emptyBoard = (): GameState['board'] =>
  Object.fromEntries(Object.keys(nodesById).map((nodeId) => [nodeId, null]))

const snapshot = (): GameState => ({
  board: emptyBoard(),
  turn: 0,
  moveCount: 0,
  noCaptureMoves: 0,
  eliminated: { 0: false, 1: false, 2: false, 3: false },
  revealedFlags: { 0: false, 1: false, 2: false, 3: false },
  winner: null,
  lastMove: null,
  record: null,
})

const makeEntry = (overrides: Partial<ArchivedReplay> = {}): ArchivedReplay => ({
  id: 'r1',
  name: '对局甲',
  createdAt: 1000,
  mode: 'hotseat',
  playerNames: ['青衫客', '沙鸥', '北辰', '听雨'],
  moveCount: 10,
  winner: 0,
  favorite: false,
  rulesVersion: 10,
  timeline: [],
  events: [],
  comments: {},
  perspective: 0,
  ...overrides,
})

const utf8Bytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length

// 修复前的参考实现：每淘汰一条都全量重新序列化估算（语义基准）
const referencePrune = (
  replays: readonly ArchivedReplay[],
  budget: number,
): ArchivedReplay[] => {
  const kept = [...replays].sort((a, b) => b.createdAt - a.createdAt)
  const removable = kept.filter((item) => !item.favorite)
  let estimate = utf8Bytes(kept)
  while (estimate > budget && removable.length > 0) {
    const oldest = removable.pop()
    if (!oldest) break
    const index = kept.indexOf(oldest)
    if (index >= 0) kept.splice(index, 1)
    estimate = utf8Bytes(kept)
  }
  return kept
}

const randomEntries = (count: number, seed: number): ArchivedReplay[] => {
  const rand = mulberry32(seed)
  const entries: ArchivedReplay[] = []
  for (let index = 0; index < count; index += 1) {
    const eventCount = Math.floor(rand() * 40)
    const events: ReplayEvent[] = Array.from({ length: eventCount }, (_, eventIndex) => ({
      id: eventIndex + 1,
      step: 0,
      text: `事件${index}-${eventIndex}-${'甲'.repeat(Math.floor(rand() * 60))}`,
    }))
    entries.push(
      makeEntry({
        id: `r-${index}`,
        createdAt: 1000 + index * 10,
        favorite: rand() < 0.2,
        name: `对局${'乙'.repeat(Math.floor(rand() * 30))}${index}`,
        timeline: Array.from({ length: Math.floor(rand() * 6) }, () => snapshot()),
        events,
      }),
    )
  }
  return entries
}

describe('perf#6 pruneArchiveByBudget 增量估算', () => {
  it('多组随机夹具下与整包重序列化参考实现结果完全一致', () => {
    for (const seed of [1, 7, 42, 2027]) {
      const entries = randomEntries(24, seed)
      for (const budget of [200, 5_000, 40_000, 200_000]) {
        const actual = pruneArchiveByBudget(entries, budget)
        const expected = referencePrune(entries, budget)
        expect(actual.map((item) => item.id)).toEqual(expected.map((item) => item.id))
        // 收藏条目不参与淘汰：全部非收藏被裁掉后收藏可能仍超预算，这是既有预算语义
        if (actual.some((item) => !item.favorite)) {
          expect(utf8Bytes(actual)).toBeLessThanOrEqual(budget)
        }
      }
    }
  })

  it('淘汰过程不随条目数重复全量序列化：JSON.stringify 调用次数 ≤ 条目数', () => {
    const entries = randomEntries(12, 99)
    const budget = utf8Bytes(entries) * 0.5 // 强制多次淘汰
    let stringifyCalls = 0
    const original = JSON.stringify
    const spy = vi.spyOn(JSON, 'stringify').mockImplementation((...args) => {
      stringifyCalls += 1
      return original(...(args as Parameters<typeof JSON.stringify>))
    })
    let kept: ArchivedReplay[]
    try {
      kept = pruneArchiveByBudget(entries, budget)
    } finally {
      spy.mockRestore()
    }
    expect(kept.length).toBeLessThan(entries.length)
    expect(stringifyCalls).toBeLessThanOrEqual(entries.length)
  })

  it('含环形引用的条目不抛异常：非收藏被按无穷大体积淘汰，收藏保留', () => {
    const circular: ArchivedReplay = makeEntry({ id: 'r-circular', createdAt: 5000 })
    const holder = { entry: circular }
    circular.timeline = [holder] as unknown as GameState[]
    const favorite = makeEntry({ id: 'r-fav', favorite: true })
    expect(() => pruneArchiveByBudget([circular, favorite], 10_000)).not.toThrow()
    const kept = pruneArchiveByBudget([circular, favorite], 10_000)
    expect(kept.map((item) => item.id)).toEqual(['r-fav'])
    expect(estimateEntryBytes(circular)).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('perf#2 归档预算为自动存档预留空间', () => {
  it('默认预算 = 4.5MiB - 自动存档预留，且预留量足够容纳长局自动存档', () => {
    expect(ARCHIVE_BYTE_BUDGET).toBe(4.5 * 1024 * 1024 - AUTOSAVE_BYTE_RESERVE)
    expect(AUTOSAVE_BYTE_RESERVE).toBeGreaterThanOrEqual(1 * 1024 * 1024)
    // Chromium 实测配额约 5.18M chars（perf 探针）：预算 + 预留 + 余量必须落在配额内
    expect(ARCHIVE_BYTE_BUDGET + 1.4 * 1024 * 1024).toBeLessThan(5.17 * 1024 * 1024)
  })

  it('按默认预算裁剪超限归档后体积落在预算内，收藏条目保留', () => {
    const entries = [
      makeEntry({ id: 'fav', favorite: true, name: '收藏' }),
      ...Array.from({ length: 6 }, (_, index) =>
        makeEntry({
          id: `big-${index}`,
          createdAt: 1000 + index,
          // 每条约 1MiB 文本，合计远超 3.25MiB 预算
          events: Array.from({ length: 2_000 }, (_, eventIndex) => ({
            id: eventIndex + 1,
            step: 0,
            text: '测'.repeat(150),
          })),
        }),
      ),
    ]
    const kept = pruneArchiveByBudget(entries)
    expect(utf8Bytes(kept)).toBeLessThanOrEqual(ARCHIVE_BYTE_BUDGET)
    expect(kept.some((item) => item.id === 'fav')).toBe(true)
    expect(kept.length).toBeLessThan(entries.length)
  })
})

describe('data#3 归档条目深嵌套未知字段被清洗', () => {
  it('normalizeArchivedReplays 剥离深嵌套未知字段，结果可安全序列化 / 克隆', () => {
    let deep: unknown = 'leaf'
    for (let index = 0; index < 10_000; index += 1) deep = [deep]
    const raw = {
      ...makeEntry({ id: 'r-deep' }),
      timeline: [{ ...snapshot(), zz: deep }],
    }
    const normalized = normalizeArchivedReplays([raw])
    expect(normalized).toHaveLength(1)
    const firstEntry = normalized[0]
    expect(firstEntry?.id).toBe('r-deep')
    const firstFrame = firstEntry?.timeline[0]
    expect((firstFrame as unknown as Record<string, unknown>).zz).toBeUndefined()
    expect(() => JSON.stringify(normalized)).not.toThrow()
    expect(() => structuredClone(firstEntry)).not.toThrow()
  })

  it('事件数量上限语义不变：无效事件不占上限（既有口径回归）', () => {
    const raw = {
      ...makeEntry({ id: 'r-events', timeline: [snapshot()] }),
      events: Array.from({ length: MAX_REPLAY_EVENTS + 1 }, (_, index) => ({
        id: index + 1,
        step: 0,
        text: `evt-${index + 1}`,
      })),
    }
    const normalized = normalizeArchivedReplays([raw])
    expect(normalized[0]?.events).toHaveLength(MAX_REPLAY_EVENTS)
  })
})
