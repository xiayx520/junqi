import { beforeEach, describe, expect, it } from 'vitest'
import { nodesById } from '../../game/board'
import type { GameState } from '../../game/types'
import { MAX_REPLAY_EVENTS, type ReplayEvent } from '../../game/replayAnalysis'
import type { ArchivedReplay } from '../replayArchive'
import {
  createArchivedReplay,
  normalizeArchiveEvents,
  normalizeArchivedReplays,
  pruneArchiveByBudget,
  saveReplayArchive,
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

const timeline = () => [snapshot()]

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
  timeline: timeline() as ArchivedReplay['timeline'],
  events: [],
  comments: {},
  perspective: 0,
  ...overrides,
})

describe('归档文本长度上限', () => {
  it('评论截断到 200 字，事件文本截断到合理上限', () => {
    const longComment = '甲'.repeat(300)
    const longEvent = '乙'.repeat(400)
    const normalized = normalizeArchivedReplays([
      makeEntry({ comments: { 0: longComment }, events: [{ id: 1, step: 1, text: longEvent }] }),
    ])
    expect(normalized[0].comments[0]).toHaveLength(200)
    expect(normalized[0].events[0].text).toHaveLength(200)
  })

  it('玩家名清洗：非字符串过滤、截断、最多 4 个', () => {
    const entry = createArchivedReplay(
      {
        createdAt: 1000,
        mode: 'hotseat',
        playerNames: ['  北辰 ', '沙阵风', '北听', '青衫客', '超长昵称甲乙丙丁戊己'],
        moveCount: 5,
        winner: 0,
        rulesVersion: 10,
        timeline: timeline() as ArchivedReplay['timeline'],
        events: [],
        perspective: 0,
      },
      [],
    )
    expect(entry.playerNames).toEqual(['北辰', '沙阵风', '北听', '青衫客'])
  })

  it('非法 createdAt 回退为 0，超大时间戳不进入归档', () => {
    const normalized = normalizeArchivedReplays([makeEntry({ createdAt: 1e308 })])
    expect(normalized[0].createdAt).toBe(0)
  })
})

describe('归档体积预算淘汰', () => {
  it('超出预算时优先淘汰最旧的非收藏条目，收藏条目保留', () => {
    const entries = [
      makeEntry({ id: 'fav', createdAt: 3000, favorite: true, timeline: [] }),
      makeEntry({ id: 'old-a', createdAt: 1000, favorite: false, timeline: [] }),
      makeEntry({ id: 'old-b', createdAt: 2000, favorite: false, timeline: [] }),
    ]
    const kept = pruneArchiveByBudget(entries, 120)
    expect(kept.map((item) => item.id)).toEqual(['fav'])
  })

  it('按真实 UTF-8 字节数估算预算，多字节中文名超预算时被淘汰', () => {
    const chineseName = '测'.repeat(80)
    const budget = 200
    const entry = {
      id: 'r1',
      name: chineseName,
      favorite: false,
      createdAt: 1,
    } as unknown as ArchivedReplay
    // 码元数低于预算（旧口径不会淘汰），但 UTF-8 字节数超过预算
    expect(JSON.stringify([entry]).length).toBeLessThanOrEqual(budget)
    const kept = pruneArchiveByBudget([entry], budget)
    expect(kept).toEqual([])
    const utf8Bytes = new TextEncoder().encode(JSON.stringify(kept)).length
    expect(utf8Bytes).toBeLessThanOrEqual(budget)
  })
})

describe('复盘事件数量上限（MAX_REPLAY_EVENTS）', () => {
  const interspersedEvents = (): ReplayEvent[] => {
    const raw: ReplayEvent[] = [
      // 夹具刻意携带归一化前的非法字段值（step 非数字 / id 负数 / 空白文本 / 非对象），
      // 断言 normalize 只保留有效事件；类型断言仅用于通过编译，不改变运行时输入
      { id: 0, step: 'bad-step' as unknown as number, text: 'normalized-bad-step' },
    ]
    for (let index = 1; index <= MAX_REPLAY_EVENTS + 1; index += 1) {
      raw.push({ id: index, step: 0, text: `valid-${index}` })
      raw.push({ id: -index, step: 0, text: '   ' })
      raw.push('bad event type' as unknown as ReplayEvent)
    }
    return raw
  }

  it('normalizeArchiveEvents 只保留前 MAX_REPLAY_EVENTS 条有效事件', () => {
    const raw = interspersedEvents()
    const normalized = normalizeArchiveEvents(raw, 0)
    expect(normalized).toHaveLength(MAX_REPLAY_EVENTS)
    expect(normalized[0]).toMatchObject({ text: 'normalized-bad-step', step: 0 })
    expect(normalized[MAX_REPLAY_EVENTS - 1]?.text).toBe(`valid-${MAX_REPLAY_EVENTS - 1}`)
    expect(normalized.some((event) => event.text.trim() === '')).toBe(false)
  })

  it('归档归一化与新建归档同样受事件数量上限约束', () => {
    const raw = interspersedEvents()
    const normalized = normalizeArchivedReplays([makeEntry({ events: raw })])
    expect(normalized[0]?.events).toHaveLength(MAX_REPLAY_EVENTS)
    expect(normalized[0]?.events[0]).toMatchObject({ text: 'normalized-bad-step', step: 0 })
    expect(normalized[0]?.events[MAX_REPLAY_EVENTS - 1]?.text).toBe(`valid-${MAX_REPLAY_EVENTS - 1}`)
    const created = createArchivedReplay(
      {
        createdAt: 1000,
        mode: 'hotseat',
        playerNames: ['甲', '乙', '丙', '丁'],
        moveCount: 1,
        winner: 0,
        rulesVersion: 10,
        timeline: timeline() as ArchivedReplay['timeline'],
        events: Array.from({ length: MAX_REPLAY_EVENTS + 1 }, (_, index) => ({
          id: index + 1,
          step: 0,
          text: `created-${index + 1}`,
        })),
        perspective: 0,
      },
      [],
    )
    expect(created.events).toHaveLength(MAX_REPLAY_EVENTS)
    expect(created.events[MAX_REPLAY_EVENTS - 1]?.text).toBe(`created-${MAX_REPLAY_EVENTS}`)
  })
})

describe('saveReplayArchive 写入结果', () => {
  beforeEach(() => {
    const map = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => map.set(key, value),
        removeItem: (key: string) => map.delete(key),
      },
      configurable: true,
    })
  })

  it('正常写入返回 true', () => {
    expect(saveReplayArchive([makeEntry()])).toBe(true)
  })

  it('配额抛错返回 false，不假成功', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => null,
        setItem: () => {
          throw new DOMException('QuotaExceeded', 'QuotaExceededError')
        },
        removeItem: () => {},
      },
      configurable: true,
    })
    expect(saveReplayArchive([makeEntry()])).toBe(false)
  })
})
