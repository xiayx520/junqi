import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  loadSettings,
  normalizeSettings,
  saveSettings,
} from '../storage'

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

describe('设置持久化与迁移', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    })
  })

  it('缺省设置包含批次 1 体验字段', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      colorBlindAssist: false,
      animationLevel: 'full',
      battleFxLevel: 'full',
      lowPerformanceMode: false,
      battleResultCard: true,
      battleRuleHints: false,
    })
  })

  it('normalizeSettings 填充缺失字段并过滤非法值', () => {
    const result = normalizeSettings({
      mode: 'ai',
      visibility: 'invalid',
      wordMode: 'one',
      sound: false,
      aiDifficulty: 'mcts',
      aiTimeBudgetMs: -5,
      animationLevel: 'tiny',
      battleFxLevel: 'simple',
      colorBlindAssist: true,
      lowPerformanceMode: 'yes',
    })
    expect(result).toMatchObject({
      mode: 'ai',
      visibility: DEFAULT_SETTINGS.visibility,
      wordMode: 'one',
      sound: false,
      autoRotate: DEFAULT_SETTINGS.autoRotate,
      aiDifficulty: 'mcts',
      aiTimeBudgetMs: DEFAULT_SETTINGS.aiTimeBudgetMs,
      animationLevel: 'full',
      battleFxLevel: 'simple',
      colorBlindAssist: true,
      lowPerformanceMode: false,
      battleResultCard: true,
      battleRuleHints: false,
    })
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(normalizeSettings([])).toEqual(DEFAULT_SETTINGS)
  })

  it('读取 v1 设置并迁移到 v2，保留原有字段', () => {
    globalThis.localStorage.setItem(
      'junqi.settings.v1',
      JSON.stringify({
        mode: 'ai',
        visibility: 'dark',
        wordMode: 'one',
        sound: false,
        autoRotate: false,
        aiDifficulty: 'search',
        aiTimeBudgetMs: 1600,
      }),
    )
    const loaded = loadSettings()
    expect(loaded).toMatchObject({
      mode: 'ai',
      visibility: 'dark',
      wordMode: 'one',
      sound: false,
      autoRotate: false,
      aiDifficulty: 'search',
      aiTimeBudgetMs: 1600,
      colorBlindAssist: false,
      animationLevel: 'full',
      battleResultCard: true,
    })
    expect(JSON.parse(globalThis.localStorage.getItem('junqi.settings.v2') ?? 'null')).toEqual(loaded)
  })

  it('saveSettings 写入 v2 并可重新读取', () => {
    saveSettings({
      ...DEFAULT_SETTINGS,
      animationLevel: 'reduced',
      battleFxLevel: 'simple',
      lowPerformanceMode: true,
      colorBlindAssist: true,
      battleResultCard: false,
      battleRuleHints: true,
    })
    expect(globalThis.localStorage.getItem('junqi.settings.v2')).toBeTruthy()
    expect(loadSettings()).toMatchObject({
      animationLevel: 'reduced',
      battleFxLevel: 'simple',
      lowPerformanceMode: true,
      colorBlindAssist: true,
      battleResultCard: false,
      battleRuleHints: true,
    })
  })
})