import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  loadProgress,
  loadSavedLayouts,
  loadSettings,
  normalizeSettings,
  resetProfiles,
  resetProgress,
  saveProgress,
  saveSavedLayouts,
  saveSettings,
} from '../storage'
import { createRandomLayout, toRelativeLayout } from '../../game/setup'
import { LAYOUT_LIBRARY_LIMIT, type SavedLayout } from '../layoutLibrary'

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

  it('缺省设置包含批次 1 与批次 2 字段', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      colorBlindAssist: false,
      animationLevel: 'full',
      battleFxLevel: 'full',
      lowPerformanceMode: false,
      battleResultCard: true,
      battleRuleHints: false,
      theme: 'classic',
      pieceSkin: 'theme',
      materialTexture: true,
      avatarAnimate: true,
      characterDialogue: true,
      showMovedMarker: false,
      uiScale: 1,
      pieceFontSize: 'medium',
      highContrast: false,
      volumes: { move: 1, battle: 1, countdown: 1 },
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
      characterDialogue: true,
      theme: 'classic',
      uiScale: 1,
      volumes: { move: 1, battle: 1, countdown: 1 },
    })
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(normalizeSettings([])).toEqual(DEFAULT_SETTINGS)
  })

  it('normalizeSettings 校验主题、棋子外观、界面缩放与分类音量', () => {
    const result = normalizeSettings({
      theme: 'fieldHQ',
      pieceSkin: 'unknown',
      pieceFontSize: 'huge',
      uiScale: 2,
      highContrast: 'yes',
      materialTexture: false,
      avatarAnimate: false,
      characterDialogue: false,
      showMovedMarker: true,
      volumes: { move: -0.5, battle: 2, countdown: 'bad' },
    })
    expect(result).toMatchObject({
      theme: 'fieldHQ',
      pieceSkin: 'theme',
      pieceFontSize: 'medium',
      uiScale: 1.15,
      highContrast: false,
      materialTexture: false,
      avatarAnimate: false,
      characterDialogue: false,
      showMovedMarker: true,
      volumes: { move: 0, battle: 1, countdown: 1 },
    })
    expect(normalizeSettings({ theme: 'unknownTheme' }).theme).toBe('classic')
    expect(normalizeSettings({ uiScale: 0.5 }).uiScale).toBe(0.9)
    expect(normalizeSettings({ uiScale: 1.07 }).uiScale).toBe(1.07)
    expect(normalizeSettings({ pieceSkin: 'classic', pieceFontSize: 'large' })).toMatchObject({
      pieceSkin: 'classic',
      pieceFontSize: 'large',
    })
  })

  it('保存批次 2 视觉与音量设置并可重新读取', () => {
    saveSettings({
      ...DEFAULT_SETTINGS,
      theme: 'fieldHQ',
      pieceSkin: 'classic',
      materialTexture: false,
      avatarAnimate: false,
      characterDialogue: false,
      showMovedMarker: true,
      uiScale: 1.1,
      pieceFontSize: 'large',
      highContrast: true,
      volumes: { move: 0.5, battle: 0.25, countdown: 0.75 },
    })
    expect(loadSettings()).toMatchObject({
      theme: 'fieldHQ',
      pieceSkin: 'classic',
      materialTexture: false,
      avatarAnimate: false,
      characterDialogue: false,
      showMovedMarker: true,
      uiScale: 1.1,
      pieceFontSize: 'large',
      highContrast: true,
      volumes: { move: 0.5, battle: 0.25, countdown: 0.75 },
    })
  })

  it('收藏进度独立持久化，重置战绩不影响收藏', () => {
    const saved = loadProgress()
    saved.counters.games = 2
    saved.counters.wins = 1
    saved.unlocked = ['badge-rookie', 'frame-bronze']
    saved.equipped[0] = { frame: 'frame-bronze', badge: 'badge-rookie' }
    saveProgress(saved)
    expect(globalThis.localStorage.getItem('junqi.progress.v1')).toBeTruthy()
    expect(loadProgress()).toMatchObject({
      counters: { games: 2, wins: 1 },
      unlocked: ['badge-rookie', 'frame-bronze'],
      equipped: { 0: { frame: 'frame-bronze', badge: 'badge-rookie' } },
    })
    resetProfiles()
    expect(loadProgress().unlocked).toEqual(['badge-rookie', 'frame-bronze'])
    resetProgress()
    expect(loadProgress()).toMatchObject({
      counters: { games: 0, wins: 0, captures: 0, flags: 0 },
      unlocked: [],
      equipped: { 0: { frame: null, badge: null } },
    })
  })

  it('损坏或非法的收藏数据会回退为空进度', () => {
    globalThis.localStorage.setItem('junqi.progress.v1', '{bad-json')
    expect(loadProgress().unlocked).toEqual([])
    globalThis.localStorage.setItem('junqi.progress.v1', JSON.stringify({ counters: { games: -1 } }))
    expect(loadProgress().counters.games).toBe(0)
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

describe('布局库读取裁剪', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    })
  })

  it('loadSavedLayouts 读取 31 条合法布局时裁剪为 30 条', () => {
    const cells = toRelativeLayout(0, createRandomLayout(0))
    const overLimit: SavedLayout[] = Array.from(
      { length: LAYOUT_LIBRARY_LIMIT + 1 },
      (_, index) => ({
        id: `l${index}`,
        name: `布局${index}`,
        seat: 0,
        createdAt: index + 1,
        updatedAt: index + 1,
        lastUsedAt: 0,
        cells,
      }),
    )
    expect(saveSavedLayouts(overLimit)).toBe(true)
    const loaded = loadSavedLayouts()
    expect(loaded).toHaveLength(LAYOUT_LIBRARY_LIMIT)
    expect(loaded.map((item) => item.id)).toEqual(
      overLimit.slice(0, LAYOUT_LIBRARY_LIMIT).map((item) => item.id),
    )
  })
})