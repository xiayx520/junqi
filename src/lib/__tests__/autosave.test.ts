import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGame, cloneGame } from '../../game/engine'
import { createRandomLayouts, mulberry32 } from '../../game/setup'
import type { Seat } from '../../game/types'
import { RULES_VERSION } from '../../net/protocol'
import {
  AUTOSAVE_KEY,
  AUTOSAVE_SCHEMA_VERSION,
  LOCAL_TURN_MS,
  clearAutosave,
  loadAutosave,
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
  const layouts = createRandomLayouts(mulberry32(20261227))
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
    marks: { '0-commander': 'big' },
    replayEvents: [],
    systemLogs: ['对局开始，由 青衫客 先走'],
    strikes: { 0: 0, 1: 1, 2: 0, 3: 0 } as Record<Seat, number>,
    perspective: 0,
    handoff: null,
    paused: false,
    turnRemainingMs: 22_500,
  }
}

describe('本地自动存档', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('保存后可还原棋盘、时间线、事件、标记、设置与剩余时间', () => {
    const draft = createDraft()
    draft.replayEvents = [{ id: 3, step: 0, text: '测试事件' }]
    saveAutosave(draft)
    const loaded = loadAutosave()
    expect(loaded).not.toBeNull()
    expect(loaded).toMatchObject({
      schemaVersion: AUTOSAVE_SCHEMA_VERSION,
      rulesVersion: RULES_VERSION,
      mode: 'ai',
      battleSettings: draft.battleSettings,
      game: draft.game,
      timeline: draft.timeline,
      layouts: draft.layouts,
      marks: draft.marks,
      replayEvents: draft.replayEvents,
      systemLogs: draft.systemLogs,
      strikes: draft.strikes,
      perspective: 0,
      paused: false,
      turnRemainingMs: 22_500,
    })
  })

  it('JSON 损坏时安全回退并清理坏存档', () => {
    localStorage.setItem(AUTOSAVE_KEY, '{bad json')
    expect(loadAutosave()).toBeNull()
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBeNull()
  })

  it('格式版本或规则版本不匹配时拒绝并清理', () => {
    saveAutosave(createDraft())
    const saved = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}')
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ ...saved, schemaVersion: 99 }))
    expect(loadAutosave()).toBeNull()
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBeNull()

    saveAutosave(createDraft())
    const again = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}')
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ ...again, rulesVersion: RULES_VERSION + 1 }))
    expect(loadAutosave()).toBeNull()
  })

  it('时间线与当前局面不一致、已结束或缺少布局时拒绝恢复', () => {
    const draft = createDraft()
    saveAutosave(draft)
    const saved = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}')

    localStorage.setItem(
      AUTOSAVE_KEY,
      JSON.stringify({
        ...saved,
        timeline: [{ ...saved.timeline[0], moveCount: 9 }],
      }),
    )
    expect(loadAutosave()).toBeNull()

    saveAutosave({ ...draft, game: { ...draft.game, winner: 0 } })
    expect(loadAutosave()).toBeNull()

    saveAutosave(draft)
    const missingLayout = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}')
    delete missingLayout.layouts[2]
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(missingLayout))
    expect(loadAutosave()).toBeNull()
  })

  it('过滤非法标记并归一化暂停、事件与剩余时间', () => {
    saveAutosave({
      ...createDraft(),
      paused: true,
      turnRemainingMs: LOCAL_TURN_MS + 1000,
      marks: { a: 'big', b: 'unknown-mark' as never },
      replayEvents: [{ id: 1, step: 99, text: '越界步数' }],
    })
    const loaded = loadAutosave()
    expect(loaded).not.toBeNull()
    expect(loaded?.paused).toBe(true)
    expect(loaded?.turnRemainingMs).toBe(LOCAL_TURN_MS)
    expect(loaded?.marks).toEqual({ a: 'big' })
    expect(loaded?.replayEvents).toEqual([{ id: 1, step: 0, text: '越界步数' }])

    clearAutosave()
    expect(loadAutosave()).toBeNull()
  })

  it('交接状态往返保留 resumeElapsedMs 并据此还原剩余时间', () => {
    const draft = createDraft()
    saveAutosave({
      ...draft,
      handoff: { seat: draft.game.turn, kind: 'play', resumeElapsedMs: 20_000 },
      turnRemainingMs: 10_000,
    })
    const loaded = loadAutosave()
    expect(loaded?.handoff).toEqual({
      seat: draft.game.turn,
      kind: 'play',
      resumeElapsedMs: 20_000,
    })
    expect(loaded?.turnRemainingMs).toBe(10_000)

    saveAutosave({
      ...draft,
      handoff: { seat: draft.game.turn, kind: 'play', resumeElapsedMs: LOCAL_TURN_MS + 5_000 },
      turnRemainingMs: 10_000,
    })
    const clamped = loadAutosave()
    expect(clamped?.handoff?.resumeElapsedMs).toBe(LOCAL_TURN_MS)
    expect(clamped?.turnRemainingMs).toBe(0)

    saveAutosave({
      ...draft,
      handoff: { seat: draft.game.turn, kind: 'play' },
      turnRemainingMs: 10_000,
    })
    const missing = loadAutosave()
    expect(missing?.handoff).toEqual({ seat: draft.game.turn, kind: 'play' })
    expect(missing?.turnRemainingMs).toBe(LOCAL_TURN_MS)
  })

  it('读回时按时钟在走的流逝时间扣减剩余时间（29 秒前存档 → 剩余 ≤1500）', () => {
    const draft = createDraft()
    saveAutosave({ ...draft, turnRemainingMs: LOCAL_TURN_MS })
    const saved = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}')
    localStorage.setItem(
      AUTOSAVE_KEY,
      JSON.stringify({ ...saved, savedAt: Date.now() - 29_000, turnRemainingMs: LOCAL_TURN_MS }),
    )
    const loaded = loadAutosave()
    expect(loaded?.turnRemainingMs).toBeLessThanOrEqual(1_500)
    expect(loaded?.turnRemainingMs).toBeGreaterThanOrEqual(0)
  })

  it('暂停 / 弹窗冻结 / 交接存档读回不扣减剩余时间', () => {
    const draft = createDraft()
    saveAutosave({ ...draft, paused: true, turnRemainingMs: LOCAL_TURN_MS })
    const pausedRaw = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}')
    localStorage.setItem(
      AUTOSAVE_KEY,
      JSON.stringify({
        ...pausedRaw,
        savedAt: Date.now() - 29_000,
        paused: true,
        turnRemainingMs: LOCAL_TURN_MS,
      }),
    )
    expect(loadAutosave()?.turnRemainingMs).toBe(LOCAL_TURN_MS)

    saveAutosave({ ...draft, clockFrozen: true, turnRemainingMs: LOCAL_TURN_MS })
    const frozenRaw = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}')
    localStorage.setItem(
      AUTOSAVE_KEY,
      JSON.stringify({
        ...frozenRaw,
        savedAt: Date.now() - 29_000,
        clockFrozen: true,
        turnRemainingMs: LOCAL_TURN_MS,
      }),
    )
    const frozenLoaded = loadAutosave()
    expect(frozenLoaded?.turnRemainingMs).toBe(LOCAL_TURN_MS)
    expect(frozenLoaded?.clockFrozen).toBe(true)

    saveAutosave({
      ...draft,
      handoff: { seat: draft.game.turn, kind: 'play', resumeElapsedMs: 5_000 },
      turnRemainingMs: 25_000,
    })
    const handoffRaw = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) ?? '{}')
    localStorage.setItem(
      AUTOSAVE_KEY,
      JSON.stringify({
        ...handoffRaw,
        savedAt: Date.now() - 29_000,
        handoff: { seat: draft.game.turn, kind: 'play', resumeElapsedMs: 5_000 },
        turnRemainingMs: 25_000,
      }),
    )
    const handoffLoaded = loadAutosave()
    expect(handoffLoaded?.turnRemainingMs).toBe(25_000)
    expect(handoffLoaded?.handoff?.resumeElapsedMs).toBe(5_000)
  })
})