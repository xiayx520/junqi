import { beforeAll, describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { applyMove, createGame } from '../../game/engine'
import { getLegalMoves } from '../../game/moves'
import { createRandomLayouts, mulberry32 } from '../../game/setup'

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

let VisualSettings: typeof import('../../components/VisualSettings').VisualSettings
let SettingsModal: typeof import('../../components/Modals').SettingsModal
let StatsPanel: typeof import('../../components/StatsPanel').StatsPanel
let useJunqi: typeof import('../../store/gameStore').useJunqi

beforeAll(async () => {
  Object.defineProperty(globalThis, 'localStorage', { value: createMemoryStorage(), configurable: true })
  Object.defineProperty(globalThis, 'sessionStorage', { value: createMemoryStorage(), configurable: true })
  const noop = () => {}
  Object.defineProperty(globalThis, 'window', {
    value: {
      addEventListener: noop,
      removeEventListener: noop,
      setTimeout: () => 0,
      clearTimeout: noop,
      matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
      location: { reload: noop },
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'document', {
    value: {
      readyState: 'complete',
      visibilityState: 'visible',
      addEventListener: noop,
      removeEventListener: noop,
      createElement: () => ({ click: noop, href: '', download: '' }),
      querySelectorAll: () => [],
      activeElement: null,
      body: null,
      documentElement: null,
    },
    configurable: true,
  })
  VisualSettings = (await import('../../components/VisualSettings')).VisualSettings
  SettingsModal = (await import('../../components/Modals')).SettingsModal
  StatsPanel = (await import('../../components/StatsPanel')).StatsPanel
  useJunqi = (await import('../../store/gameStore')).useJunqi
})

const buttons = (html: string): string[] => html.match(/<button\b[^>]*>/g) ?? []
const hasState = (tag: string) =>
  /aria-pressed=|aria-checked=|aria-selected=|role="switch"/.test(tag)

describe('R7C-05 设置页开关 / 分段 / 模式卡片向辅助技术暴露当前状态', () => {
  it('视觉设置所有 .toggle 开关都带 aria-pressed 或 switch 语义', () => {
    const html = renderToStaticMarkup(React.createElement(VisualSettings))
    const toggles = buttons(html).filter((tag) => /class="[^"]*\btoggle\b/.test(tag))
    expect(toggles.length).toBeGreaterThan(0)
    expect(toggles.filter((tag) => !hasState(tag))).toEqual([])
  })

  it('视觉设置当前选中的分段按钮带选中语义', () => {
    const html = renderToStaticMarkup(React.createElement(VisualSettings))
    const segmentedActive = buttons(html).filter(
      (tag) => /class="active"/.test(tag) && !/role="tab"/.test(tag),
    )
    expect(segmentedActive.length).toBeGreaterThan(0)
    expect(segmentedActive.filter((tag) => !hasState(tag))).toEqual([])
  })

  it('系统设置选中的模式 / 明暗选项卡片带 aria-pressed 或 radio 语义', () => {
    Object.assign(useJunqi.getInitialState(), {
      modal: 'settings',
      settings: { ...useJunqi.getInitialState().settings, mode: 'hotseat' },
    })
    const html = renderToStaticMarkup(React.createElement(SettingsModal))
    const activeOptions = buttons(html).filter((tag) => /class="option-card active"/.test(tag))
    expect(activeOptions.length).toBeGreaterThan(0)
    expect(activeOptions.filter((tag) => !hasState(tag))).toEqual([])
  })
})

describe('R7C-06 复盘空座位名在战报面板的回退展示', () => {
  it('座位名字为空字符串时战报行回退到本地昵称而不是渲染空名', () => {
    const layouts = createRandomLayouts(mulberry32(20270503))
    const first = createGame(layouts, { 0: 0, 1: 0, 2: 1, 3: 1 })
    const seat0Node = Object.entries(first.board).find(
      ([nodeId, piece]) => piece?.owner === 0 && getLegalMoves(first, nodeId).length > 0,
    )?.[0]
    expect(seat0Node).toBeTruthy()
    const move = getLegalMoves(first, seat0Node as string)[0]
    const next = applyMove(first, move).state
    next.winner = 0
    const base = useJunqi.getInitialState()
    const profiles = base.profiles.map((profile, index) => ({
      ...profile,
      name: ['甲', '乙', '丙', '丁'][index] as string,
    }))
    Object.assign(base, {
      stage: 'end',
      settings: { ...base.settings, mode: 'hotseat', visibility: 'open' },
      game: next,
      timeline: [first, next],
      replayIndex: 1,
      replayPlayerNames: ['', '乙', '', ''],
      replayEvents: [],
      systemLogs: [],
      profiles,
      perspective: 0,
      modal: 'none',
      handoff: null,
    })
    const html = renderToStaticMarkup(React.createElement(StatsPanel))
    const recordLines = [...html.matchAll(/<span class="log-bullet">·<\/span>([^<]*)</g)].map(
      (match) => match[1],
    )
    expect(recordLines.length).toBeGreaterThan(0)
    expect(recordLines.some((text) => text.includes('甲：'))).toBe(true)
    expect(recordLines.some((text) => text.startsWith('：') || text.startsWith(' '))).toBe(false)
  })
})
