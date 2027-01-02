import { beforeEach, describe, expect, it } from 'vitest'
import { createGame, cloneGame } from '../../game/engine'
import { createRandomLayouts, mulberry32 } from '../../game/setup'
import type { Seat } from '../../game/types'
import { MAX_REPLAY_EVENTS } from '../../game/replayAnalysis'
import { RULES_VERSION } from '../../net/protocol'
import {
  AUTOSAVE_KEY,
  clearTabAutosaveBackup,
  loadAutosave,
  loadTabAutosaveBackup,
  saveAutosave,
  saveTabAutosaveBackup,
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

describe('自动存档写入结果与实例标识', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    })
  })

  it('正常写入返回 true，并保留 instanceId', () => {
    expect(saveAutosave(createDraft())).toBe(true)
    const loaded = loadAutosave()
    expect(loaded).not.toBeNull()
    expect(loaded?.instanceId).toBe('instance-a')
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
    expect(saveAutosave(createDraft())).toBe(false)
  })

  it('非法 savedAt（1e308）被拒绝并清理坏存档', () => {
    localStorage.setItem(
      AUTOSAVE_KEY,
      JSON.stringify({ ...createDraft(), schemaVersion: 1, rulesVersion: RULES_VERSION, savedAt: 1e308 }),
    )
    expect(loadAutosave()).toBeNull()
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBeNull()
  })

  it('isGameState 拒绝 hidden 裁剪占位棋种（L-2）', async () => {
    const { isGameState } = await import('../autosave')
    const draft = createDraft()
    expect(isGameState(draft.game)).toBe(true)
    const game = cloneGame(draft.game)
    const nodeId = Object.keys(game.board).find((id) => game.board[id] !== null)!
    game.board[nodeId] = { ...game.board[nodeId]!, type: 'hidden' }
    expect(isGameState(game)).toBe(false)
  })

  it('读取自动存档时无效事件不占上限，超出上限保留最新 10000 条有效事件', () => {
    const draft = createDraft()
    draft.replayEvents = [{ id: 0, step: 'bad-step' as never, text: 'normalized-bad-step' }]
    for (let index = 1; index <= MAX_REPLAY_EVENTS + 1; index += 1) {
      draft.replayEvents.push({ id: index, step: 0, text: `valid-${index}` })
      draft.replayEvents.push({ id: -index, step: 0, text: '   ' })
      draft.replayEvents.push('bad event type' as never)
    }
    expect(saveAutosave(draft)).toBe(true)
    // 有效事件共 10002 条：写入按上限裁剪后丢弃最旧的 2 条（normalized-bad-step、valid-1）
    const loaded = loadAutosave()
    expect(loaded?.replayEvents).toHaveLength(MAX_REPLAY_EVENTS)
    expect(loaded?.replayEvents[0]).toMatchObject({ text: 'valid-2', step: 0 })
    expect(loaded?.replayEvents[MAX_REPLAY_EVENTS - 1]?.text).toBe(
      `valid-${MAX_REPLAY_EVENTS + 1}`,
    )
    expect(
      loaded?.replayEvents.some(
        (event) => typeof event.text === 'string' && event.text.trim() === '',
      ),
    ).toBe(false)
  })
})

describe('跨标签自动存档主标识与本标签备份（D-07）', () => {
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

  it('主存档与标签备份分别保存 ownerTabId，清理备份不影响公共存档', () => {
    const draft = { ...createDraft(), ownerTabId: 'tab-owner-a' }
    expect(saveAutosave(draft)).toBe(true)
    expect(saveTabAutosaveBackup({ ...draft, instanceId: 'instance-tab' })).toBe(true)
    expect(loadAutosave()?.ownerTabId).toBe('tab-owner-a')
    expect(loadAutosave()?.instanceId).toBe('instance-a')
    const backup = loadTabAutosaveBackup()
    expect(backup?.ownerTabId).toBe('tab-owner-a')
    expect(backup?.instanceId).toBe('instance-tab')
    clearTabAutosaveBackup()
    expect(loadTabAutosaveBackup()).toBeNull()
    expect(loadAutosave()?.instanceId).toBe('instance-a')
  })

  it('损坏的标签备份会清理并返回 null，ownerTabId 超长时截断到 64 字符', () => {
    sessionStorage.setItem('junqi.autosave.tab', '{broken')
    expect(loadTabAutosaveBackup()).toBeNull()
    expect(sessionStorage.getItem('junqi.autosave.tab')).toBeNull()
    expect(saveTabAutosaveBackup({ ...createDraft(), ownerTabId: 'x'.repeat(120) })).toBe(true)
    expect(loadTabAutosaveBackup()?.ownerTabId).toHaveLength(64)
  })

  it('标签备份读回同样按时钟流逝扣减剩余时间，暂停存档不扣减', () => {
    expect(saveTabAutosaveBackup({ ...createDraft(), turnRemainingMs: 30_000 })).toBe(true)
    const raw = JSON.parse(sessionStorage.getItem('junqi.autosave.tab') ?? '{}')
    sessionStorage.setItem(
      'junqi.autosave.tab',
      JSON.stringify({ ...raw, savedAt: Date.now() - 29_000, turnRemainingMs: 30_000 }),
    )
    const loaded = loadTabAutosaveBackup()
    expect(loaded?.turnRemainingMs).toBeLessThanOrEqual(1_500)
    expect(loaded?.turnRemainingMs).toBeGreaterThanOrEqual(0)

    expect(
      saveTabAutosaveBackup({ ...createDraft(), paused: true, turnRemainingMs: 30_000 }),
    ).toBe(true)
    const pausedRaw = JSON.parse(sessionStorage.getItem('junqi.autosave.tab') ?? '{}')
    sessionStorage.setItem(
      'junqi.autosave.tab',
      JSON.stringify({
        ...pausedRaw,
        savedAt: Date.now() - 29_000,
        paused: true,
        turnRemainingMs: 30_000,
      }),
    )
    expect(loadTabAutosaveBackup()?.turnRemainingMs).toBe(30_000)
  })
})
