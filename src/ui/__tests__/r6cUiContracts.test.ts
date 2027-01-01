/// <reference types="node" />
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createGame } from '../../game/engine'
import { createRandomLayouts, mulberry32 } from '../../game/setup'
import { CONTRAST_AA_NORMAL, contrastRatio, parseColor } from '../contrast'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

type CssRule = { selectors: string[]; body: string }

const parseTopLevelRules = (css: string): CssRule[] => {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: CssRule[] = []
  let index = 0
  while (index < source.length) {
    const brace = source.indexOf('{', index)
    if (brace === -1) break
    const selectorText = source.slice(index, brace).trim()
    let depth = 1
    let cursor = brace + 1
    while (cursor < source.length && depth > 0) {
      if (source[cursor] === '{') depth += 1
      else if (source[cursor] === '}') depth -= 1
      cursor += 1
    }
    const body = source.slice(brace + 1, cursor - 1)
    if (selectorText && !selectorText.startsWith('@')) {
      rules.push({
        selectors: selectorText.split(',').map((selector) => selector.replace(/\s+/g, ' ').trim()),
        body,
      })
    }
    index = cursor
  }
  return rules
}

const hexIn = (body: string, prop: 'color' | 'background' = 'color'): string | null =>
  body.match(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*(#[0-9a-fA-F]{6})`))?.[1] ?? null

const declared = (rules: CssRule[], selector: string, prop: 'color' | 'background' = 'color') => {
  const matched = rules.filter((rule) => rule.selectors.includes(selector))
  for (let index = matched.length - 1; index >= 0; index -= 1) {
    const value = hexIn(matched[index].body, prop)
    if (value) return value
  }
  return null
}

// 从主题 --modal-bg 解析最亮处：径向提亮 rgba 叠在线性渐变起点色上的合成色
const modalBrightestComposite = (css: string): string => {
  const modalBg = css.match(/--modal-bg\s*:\s*([\s\S]*?);/)?.[1] ?? ''
  const radial = modalBg.match(/rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/)
  const linear = modalBg.match(/linear-gradient\([^)]*?,\s*(#[0-9a-fA-F]{6})/)
  const base = linear ? parseColor(linear[1]) : null
  if (!base) throw new Error(`无法解析 --modal-bg: ${modalBg}`)
  if (!radial) return linear?.[1] as string
  const alpha = Number(radial[4])
  const blend = (top: number, bottom: number) => Math.round(top * alpha + bottom * (1 - alpha))
  const r = blend(Number(radial[1]), base.r)
  const g = blend(Number(radial[2]), base.g)
  const b = blend(Number(radial[3]), base.b)
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

describe('R6C-01 输入法组合态按 Esc 不误关弹窗 / 取消重命名 / 关闭快捷聊天', () => {
  const modals = read('../../components/Modals.tsx')
  const lines = modals.split('\n')

  it('所有 Escape 分支都跳过 IME 组合态', () => {
    const branches = lines
      .map((line, index) => ({ line, number: index + 1 }))
      .filter(
        ({ line }) =>
          line.includes("event.key === 'Escape'") && !line.trim().startsWith('//'),
      )
    expect(branches.length).toBeGreaterThanOrEqual(7)
    const unguarded = branches
      .filter(({ line, number }) => {
        const snippet = lines.slice(number - 1, number + 11).join('\n')
        return (
          !line.includes('isCompositionKey') &&
          !snippet.includes('isComposing') &&
          !snippet.includes('keyCode === 229') &&
          !snippet.includes('isCompositionKey')
        )
      })
      .map(({ line, number }) => `Modals.tsx:${number}: ${line.trim()}`)
    expect(unguarded).toEqual([])
  })

  it('useDialogFocus 的 Escape 分支识别组合态', () => {
    const hook = read('../useDialogFocus.ts')
    const start = hook.indexOf("if (event.key === 'Escape')")
    expect(start).toBeGreaterThan(-1)
    expect(hook.slice(start, start + 400)).toMatch(/isCompositionKey|isComposing/)
  })

  it('QuickChat 的 window Escape 监听跳过组合态与文本输入目标', () => {
    const quick = read('../../components/QuickChat.tsx')
    const start = quick.indexOf('const closeOnEscape')
    expect(start).toBeGreaterThan(-1)
    const handler = quick.slice(start, start + 340)
    expect(handler).toMatch(/isCompositionKey|isComposing/)
    expect(handler).toMatch(/INPUT/)
    expect(handler).toMatch(/TEXTAREA/)
  })
})

describe('R6C-03 四主题弹窗列表 / 状态 / 结算 / 导入 / 续局文字对比度', () => {
  const base = parseTopLevelRules(read('../../styles.css'))
  const themes = {
    classic: parseTopLevelRules(read('../../theme/themes/classic.css')),
    fieldHQ: parseTopLevelRules(read('../../theme/themes/fieldHQ.css')),
    chibiAcademy: parseTopLevelRules(read('../../theme/themes/chibiAcademy.css')),
    inkLegion: parseTopLevelRules(read('../../theme/themes/inkLegion.css')),
  }
  const themeCss = {
    classic: read('../../theme/themes/classic.css'),
    fieldHQ: read('../../theme/themes/fieldHQ.css'),
    chibiAcademy: read('../../theme/themes/chibiAcademy.css'),
    inkLegion: read('../../theme/themes/inkLegion.css'),
  }
  const selectors = [
    '.layout-info b',
    '.layout-info span',
    '.layout-info .layout-last-used',
    '.replay-name',
    '.replay-meta',
    '.replay-result',
    '.replay-empty',
    '.replay-empty b',
    '.online-status',
    '.result-hero h3',
    '.result-hero p',
    '.result-row',
    '.result-row.head',
    '.result-row.winner',
    '.result-player',
    '.import-drop',
    '.import-drop b',
    '.import-drop span',
    '.import-note',
    '.resume-row',
    '.resume-row b',
  ]

  it('按弹窗渐变最亮处（含径向提亮合成）全部达到 WCAG AA 4.5:1', () => {
    const failures: string[] = []
    for (const theme of Object.keys(themes) as Array<keyof typeof themes>) {
      const background = modalBrightestComposite(themeCss[theme])
      for (const selector of selectors) {
        const fg =
          declared(themes[theme], `html[data-theme='${theme}'] ${selector}`) ??
          declared(base, selector)
        if (!fg) {
          failures.push(`${theme} ${selector}: 缺少颜色`)
          continue
        }
        const ratio = contrastRatio(fg, background)
        if (ratio < CONTRAST_AA_NORMAL) {
          failures.push(`${theme} ${selector}: ${fg} on ${background} = ${ratio.toFixed(2)}`)
        }
      }
    }
    expect(failures).toEqual([])
  })
})

describe('R6C-04 移动端横屏快捷聊天保留安全区扣减', () => {
  const css = read('../../styles.css')

  const extractBlock = (source: string, openIndex: number): string => {
    let depth = 0
    for (let i = openIndex; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1
      else if (source[i] === '}') {
        depth -= 1
        if (depth === 0) return source.slice(openIndex + 1, i)
      }
    }
    return ''
  }

  it('landscape 媒体查询中的 .scene.mobile .quick-chat-panel 仍扣除左右 / 底部 / 顶部安全区', () => {
    const marker = '@media (orientation: landscape) and (max-height: 620px)'
    const start = css.indexOf(marker)
    expect(start).toBeGreaterThan(-1)
    const mediaBlock = extractBlock(css, css.indexOf('{', start))
    const ruleStart = mediaBlock.indexOf('.scene.mobile .quick-chat-panel')
    expect(ruleStart).toBeGreaterThan(-1)
    const body = extractBlock(mediaBlock, mediaBlock.indexOf('{', ruleStart))
    const left = body.slice(body.indexOf('left:'), body.indexOf('width:'))
    const width = body.slice(body.indexOf('width:'), body.indexOf('bottom:'))
    const bottom = body.slice(body.indexOf('bottom:'), body.indexOf('max-height:'))
    const maxHeight = body.slice(body.indexOf('max-height:'))
    expect(left).toMatch(/env\(safe-area-inset-left\)/)
    expect(left).toMatch(/env\(safe-area-inset-right\)/)
    expect(width).toMatch(/env\(safe-area-inset-left\)/)
    expect(width).toMatch(/env\(safe-area-inset-right\)/)
    expect(bottom).toContain('env(safe-area-inset-bottom)')
    expect(maxHeight).toContain('env(safe-area-inset-top)')
  })
})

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

let ReplayLibraryModal: typeof import('../../components/Modals').ReplayLibraryModal
let PlayerCard: typeof import('../../components/PlayerCard').PlayerCard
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
  ReplayLibraryModal = (await import('../../components/Modals')).ReplayLibraryModal
  PlayerCard = (await import('../../components/PlayerCard')).PlayerCard
  useJunqi = (await import('../../store/gameStore')).useJunqi
})

describe('R6C-05 最近对局列表过滤空座位名后再 join', () => {
  const duelEntry = {
    id: 'duel-r6c',
    name: '双人局',
    createdAt: 1000,
    mode: 'online' as const,
    playerNames: ['甲', '', '乙', ''],
    moveCount: 3,
    winner: 1 as const,
    favorite: false,
    rulesVersion: 1,
    timeline: [],
    events: [],
    comments: {},
    perspective: 0 as const,
  }

  it('双人局空座位不渲染连续 / 首尾顿号', () => {
    Object.assign(useJunqi.getInitialState(), {
      modal: 'replays',
      replayArchive: [duelEntry],
      currentReplayId: null,
    })
    const html = renderToStaticMarkup(React.createElement(ReplayLibraryModal))
    expect(html.match(/class="replay-players"[^>]*>([^<]*)</)?.[1]).toBe('甲、乙')
  })

  it('四个空名回退“未知玩家”', () => {
    Object.assign(useJunqi.getInitialState(), {
      modal: 'replays',
      replayArchive: [{ ...duelEntry, id: 'legacy-empty', playerNames: ['', '', '', ''] }],
      currentReplayId: null,
    })
    const html = renderToStaticMarkup(React.createElement(ReplayLibraryModal))
    expect(html.match(/class="replay-players"[^>]*>([^<]*)</)?.[1]).toBe('未知玩家')
  })
})

describe('R6C-06 双人局复盘空座位渲染空位占位，真参赛者出局展示保留', () => {
  const prepare = (seat: 0 | 1 | 2 | 3, eliminatedSeats: Array<0 | 1 | 2 | 3> = [1, 3]) => {
    const layouts = createRandomLayouts(mulberry32(20270502))
    const game = createGame(layouts, { 0: 0, 1: 0, 2: 1, 3: 1 })
    game.winner = 1
    for (const eliminatedSeat of eliminatedSeats) game.eliminated[eliminatedSeat] = true
    Object.assign(useJunqi.getInitialState(), {
      stage: 'end',
      settings: { ...useJunqi.getInitialState().settings, mode: 'hotseat' },
      game,
      replayIndex: 0,
      replayPlayerNames: ['甲', '', '乙', ''],
      perspective: 0,
      roomSeats: { 0: null, 1: null, 2: null, 3: null },
      mySeat: null,
      roomStatus: null,
      spectating: false,
    })
    return renderToStaticMarkup(React.createElement(PlayerCard, { seat }))
  }

  it('空座位不显示“出局”章与 eliminated 状态', () => {
    const html = prepare(1)
    expect(html).not.toContain('出局')
    expect(html).not.toContain('eliminated')
  })

  it('空座位不渲染空白昵称角色卡（渲染空位占位）', () => {
    const html = prepare(1)
    expect(html).not.toContain('<span class="player-name"></span>')
    expect(html).toContain('empty-player')
    expect(html).toContain('空位')
  })

  it('真参赛者出局仍保留出局章与昵称', () => {
    const html = prepare(0, [0])
    expect(html).toContain('甲')
    expect(html).toContain('出局')
  })
})
