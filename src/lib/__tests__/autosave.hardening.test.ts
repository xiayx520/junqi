import { beforeEach, describe, expect, it } from 'vitest'
import { nodesById } from '../../game/board'
import { cloneGame, createGame } from '../../game/engine'
import { MAX_REPLAY_EVENTS } from '../../game/replayAnalysis'
import { createRandomLayouts, mulberry32 } from '../../game/setup'
import { RULES_VERSION } from '../../net/protocol'
import type { GameState, Seat } from '../../game/types'
import {
  AUTOSAVE_KEY,
  MAX_MOVE_PATH_LENGTH,
  isGameState,
  loadAutosave,
  loadTabAutosaveBackup,
  sanitizeGameState,
  saveAutosave,
  type LocalAutosaveDraft,
} from '../autosave'

const createMemoryStorage = (): Storage => {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

const createDraft = (): LocalAutosaveDraft => {
  const layouts = createRandomLayouts(mulberry32(20270102))
  const game = createGame(layouts)
  return {
    mode: 'ai',
    battleSettings: {
      mode: 'ai',
      visibility: 'dark',
      wordMode: 'two',
      autoRotate: true,
      aiDifficulty: 'mcts',
      aiTimeBudgetMs: 1600,
    },
    game,
    timeline: [cloneGame(game)],
    layouts,
    marks: {},
    replayEvents: [],
    systemLogs: ['对局开始'],
    strikes: { 0: 0, 1: 1, 2: 0, 3: 0 } as Record<Seat, number>,
    perspective: 0,
    handoff: null,
    paused: false,
    turnRemainingMs: 22_500,
    instanceId: 'instance-a',
  }
}

// 深嵌套 JSON 文本：JSON.stringify 对该深度的对象会爆栈，必须以文本形式注入存档字符串
const deepArrayJson = (depth: number): string => {
  let text = '"leaf"'
  for (let index = 0; index < depth; index += 1) text = `[${text}]`
  return text
}

const injectDeepUnknownField = (rawText: string): string =>
  rawText.replace('"game":{', `"game":{"zz":${deepArrayJson(10_000)},`)

describe('data#1 深嵌套未知字段的自动存档不再使启动崩溃', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    })
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: createMemoryStorage(),
      configurable: true,
    })
  })

  it('共享自动存档含深嵌套未知字段时 loadAutosave 不抛异常，未知字段被剥离、合法数据保留', () => {
    expect(saveAutosave(createDraft())).toBe(true)
    const rawText = localStorage.getItem(AUTOSAVE_KEY)
    expect(rawText).toContain('"game":{')
    localStorage.setItem(AUTOSAVE_KEY, injectDeepUnknownField(rawText ?? ''))

    let loaded: ReturnType<typeof loadAutosave>
    expect(() => {
      loaded = loadAutosave()
    }).not.toThrow()
    expect(loaded!).not.toBeNull()
    expect((loaded!.game as unknown as Record<string, unknown>).zz).toBeUndefined()
    expect(loaded!.game.board).toEqual(createDraft().game.board)
    expect(loaded!.timeline).toHaveLength(1)
    expect(loaded!.instanceId).toBe('instance-a')
  })

  it('标签备份路径同样剥离深嵌套未知字段且不抛异常', () => {
    expect(saveAutosave(createDraft())).toBe(true)
    const rawText = localStorage.getItem(AUTOSAVE_KEY) ?? ''
    sessionStorage.setItem('junqi.autosave.tab', injectDeepUnknownField(rawText))
    let backup: ReturnType<typeof loadTabAutosaveBackup>
    expect(() => {
      backup = loadTabAutosaveBackup()
    }).not.toThrow()
    expect(backup!).not.toBeNull()
    expect((backup!.game as unknown as Record<string, unknown>).zz).toBeUndefined()
  })

  it('损坏的共享自动存档被安全清理并返回 null（对照 loadTabAutosaveBackup 原有行为）', () => {
    localStorage.setItem(AUTOSAVE_KEY, '{"schemaVersion":1,"game":{"board":{}}')
    expect(loadAutosave()).toBeNull()
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBeNull()
  })
})

describe('sanitizeGameState 白名单重建', () => {
  it('剥离未知字段并保留全部已知字段（teams/participants/lastMove.path/record.flagDown）', () => {
    const draft = createDraft()
    const polluted = {
      ...cloneGame(draft.game),
      zz: { deep: [1, 2, 3] },
    } as unknown as GameState
    const clean = sanitizeGameState(polluted)
    expect(clean).not.toBeNull()
    expect((clean as unknown as Record<string, unknown>).zz).toBeUndefined()
    expect(clean).toEqual(draft.game)
  })

  it('保留 lastMove.path 与 record.flagDown，非法输入返回 null', () => {
    const draft = createDraft()
    const withMove = cloneGame(draft.game)
    const from = Object.keys(nodesById)[0]
    const to = Object.keys(nodesById)[1]
    withMove.lastMove = { from, to, path: [from, to] }
    withMove.record = {
      index: 1,
      seat: 0,
      from,
      to,
      pieceType: 'flag',
      pieceId: 'p-flag',
      capturedType: null,
      capturedOwner: null,
      outcome: 'move',
      commanderDown: false,
      flagDown: true,
    }
    const clean = sanitizeGameState(withMove)
    expect(clean?.lastMove).toEqual({ from, to, path: [from, to] })
    expect(clean?.record?.flagDown).toBe(true)

    expect(sanitizeGameState(null)).toBeNull()
    expect(sanitizeGameState({ board: {} })).toBeNull()
    expect(sanitizeGameState({ ...cloneGame(draft.game), board: { 'bad-node': null } })).toBeNull()
  })
})

describe('data#5 lastMove.path 长度与节点合法性', () => {
  it('MAX_MOVE_PATH_LENGTH 等于棋盘节点总数', () => {
    expect(MAX_MOVE_PATH_LENGTH).toBe(Object.keys(nodesById).length)
    expect(MAX_MOVE_PATH_LENGTH).toBeGreaterThan(0)
  })

  it('isGameState 拒绝超长或含未知节点的 path，合法路径全部可通过', () => {
    const draft = createDraft()
    const nodeIds = Object.keys(nodesById)

    const legitPath = nodeIds.slice(0, MAX_MOVE_PATH_LENGTH)
    const legit = cloneGame(draft.game)
    legit.lastMove = { from: nodeIds[0], to: nodeIds[1], path: legitPath }
    expect(isGameState(legit)).toBe(true)

    const simple = cloneGame(draft.game)
    simple.lastMove = { from: nodeIds[0], to: nodeIds[1], path: [nodeIds[0], nodeIds[1]] }
    expect(isGameState(simple)).toBe(true)

    const tooLong = cloneGame(draft.game)
    tooLong.lastMove = {
      from: nodeIds[0],
      to: nodeIds[0],
      path: Array.from({ length: MAX_MOVE_PATH_LENGTH + 1 }, () => nodeIds[0]),
    }
    expect(isGameState(tooLong)).toBe(false)

    const bomb = cloneGame(draft.game)
    bomb.lastMove = {
      from: 'h0-0-0',
      to: 'h0-0-0',
      path: Array.from({ length: 100_002 }, () => 'h0-0-0'),
    }
    expect(isGameState(bomb)).toBe(false)

    const unknownNode = cloneGame(draft.game)
    unknownNode.lastMove = { from: nodeIds[0], to: nodeIds[1], path: [nodeIds[0], 'nope-node'] }
    expect(isGameState(unknownNode)).toBe(false)
  })
})

describe('data#6 replayEvents 统一截断 / 裁剪口径', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    })
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: createMemoryStorage(),
      configurable: true,
    })
  })

  it('读取时事件文本截断到 200 字，与归档口径一致', () => {
    const draft = createDraft()
    draft.replayEvents = [{ id: 1, step: 0, text: '甲'.repeat(5000) }]
    expect(saveAutosave(draft)).toBe(true)
    const loaded = loadAutosave()
    expect(loaded?.replayEvents[0]?.text).toHaveLength(200)
  })

  it('写入按 MAX_REPLAY_EVENTS 保留最新事件：10002 条有效事件落盘后只剩最新 10000 条', () => {
    const draft = createDraft()
    draft.replayEvents = [{ id: 0, step: 0, text: 'oldest-marker' }]
    for (let index = 1; index <= MAX_REPLAY_EVENTS + 1; index += 1) {
      draft.replayEvents.push({ id: index, step: 0, text: `evt-${index}` })
    }
    expect(saveAutosave(draft)).toBe(true)
    const raw = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}') as {
      replayEvents: Array<{ text: string }>
    }
    expect(raw.replayEvents).toHaveLength(MAX_REPLAY_EVENTS)
    expect(raw.replayEvents[0]?.text).toBe('evt-2')
    expect(raw.replayEvents[raw.replayEvents.length - 1]?.text).toBe(
      `evt-${MAX_REPLAY_EVENTS + 1}`,
    )
    const loaded = loadAutosave()
    expect(loaded?.replayEvents).toHaveLength(MAX_REPLAY_EVENTS)
    expect(loaded?.replayEvents.some((event) => event.text === 'oldest-marker')).toBe(false)
    expect(
      loaded?.replayEvents.some((event) => event.text === `evt-${MAX_REPLAY_EVENTS + 1}`),
    ).toBe(true)
  })

  it('读取旧版未裁剪存档（10001 条）不再静默丢弃最新一条', () => {
    const draft = createDraft()
    expect(saveAutosave(draft)).toBe(true)
    const raw = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}') as Record<string, unknown>
    raw.replayEvents = Array.from({ length: MAX_REPLAY_EVENTS + 1 }, (_, index) => ({
      id: index + 1,
      step: 0,
      text: `evt-${index + 1}`,
    }))
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(raw))
    const loaded = loadAutosave()
    expect(loaded?.replayEvents).toHaveLength(MAX_REPLAY_EVENTS)
    expect(loaded?.replayEvents[0]?.text).toBe('evt-2')
    expect(loaded?.replayEvents[MAX_REPLAY_EVENTS - 1]?.text).toBe(
      `evt-${MAX_REPLAY_EVENTS + 1}`,
    )
  })

  it('写入归一化不影响版本字段（roundtrip 保留 rulesVersion/schemaVersion）', () => {
    const draft = createDraft()
    expect(saveAutosave(draft)).toBe(true)
    const raw = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}') as Record<string, unknown>
    expect(raw.rulesVersion).toBe(RULES_VERSION)
    expect(raw.schemaVersion).toBe(1)
  })
})
