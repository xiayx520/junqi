import { beforeEach, describe, expect, it } from 'vitest'
import { createGame, cloneGame } from '../../game/engine'
import { createRandomLayouts, mulberry32 } from '../../game/setup'
import type { Seat } from '../../game/types'
import { RULES_VERSION } from '../../net/protocol'
import { AUTOSAVE_KEY, loadAutosave, saveAutosave, type LocalAutosaveDraft } from '../autosave'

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
})
