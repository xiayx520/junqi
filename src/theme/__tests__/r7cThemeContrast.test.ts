/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CONTRAST_AA_NORMAL, contrastRatio, parseColor } from '../../ui/contrast'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

type CssRule = { selectors: string[]; body: string }
type Rgb = { r: number; g: number; b: number; a: number }
type ThemeKey = 'classic' | 'fieldHQ' | 'chibiAcademy' | 'inkLegion'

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

const parseRgb = (raw: string): Rgb => {
  const value = raw.trim()
  if (value.startsWith('#')) {
    const hex = parseColor(value)
    if (!hex) throw new Error(`无法解析颜色: ${value}`)
    return { r: hex.r, g: hex.g, b: hex.b, a: 1 }
  }
  const match = value.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/)
  if (!match) throw new Error(`无法解析颜色: ${value}`)
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] === undefined ? 1 : Number(match[4]),
  }
}

const toHex = (value: Rgb): string =>
  `#${[value.r, value.g, value.b]
    .map((channel) => Math.round(channel).toString(16).padStart(2, '0'))
    .join('')}`

const composite = (top: Rgb, bottom: Rgb): Rgb => ({
  r: top.r * top.a + bottom.r * (1 - top.a),
  g: top.g * top.a + bottom.g * (1 - top.a),
  b: top.b * top.a + bottom.b * (1 - top.a),
  a: 1,
})

const firstColor = (text: string): string | null =>
  text.match(/#[0-9a-fA-F]{6}|rgba?\([^)]*\)/)?.[0] ?? null

const declaredRaw = (
  rules: CssRule[],
  selector: string,
  prop: 'color' | 'background',
): string | null => {
  const matched = rules.filter((rule) => rule.selectors.includes(selector))
  for (let index = matched.length - 1; index >= 0; index -= 1) {
    const body = matched[index].body
    const match = body.match(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`, 'i'))
    if (!match) continue
    const raw = firstColor(match[1])
    if (raw) return raw
  }
  return null
}

const base = parseTopLevelRules(read('../../styles.css'))
const themeCss: Record<ThemeKey, string> = {
  classic: read('../themes/classic.css'),
  fieldHQ: read('../themes/fieldHQ.css'),
  chibiAcademy: read('../themes/chibiAcademy.css'),
  inkLegion: read('../themes/inkLegion.css'),
}
const themes: Record<ThemeKey, CssRule[]> = {
  classic: parseTopLevelRules(themeCss.classic),
  fieldHQ: parseTopLevelRules(themeCss.fieldHQ),
  chibiAcademy: parseTopLevelRules(themeCss.chibiAcademy),
  inkLegion: parseTopLevelRules(themeCss.inkLegion),
}
const themeKeys = Object.keys(themes) as ThemeKey[]

const resolve = (
  theme: ThemeKey,
  selectors: string[],
  prop: 'color' | 'background',
): string | null => {
  for (const selector of selectors) {
    const own = declaredRaw(themes[theme], `html[data-theme='${theme}'] ${selector}`, prop)
    if (own) return own
  }
  for (const selector of selectors) {
    const raw = declaredRaw(base, selector, prop)
    if (raw) return raw
  }
  return null
}

const themeVar = (theme: ThemeKey, name: string): string => {
  const root = themes[theme].find((rule) => rule.selectors.includes(`html[data-theme='${theme}']`))
  const match = root?.body.match(new RegExp(`${name}\\s*:\\s*([\\s\\S]*?);`))
  if (!match) throw new Error(`缺少 ${theme} ${name}`)
  return match[1]
}

const modalBrightest = (css: string): Rgb => {
  const modalBg = css.match(/--modal-bg\s*:\s*([\s\S]*?);/)?.[1] ?? ''
  const radial = modalBg.match(/rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/)
  const linear = modalBg.match(/linear-gradient\([^)]*?,\s*(#[0-9a-fA-F]{6})/)
  if (!linear) throw new Error(`无法解析 --modal-bg: ${modalBg}`)
  const baseColor = parseRgb(linear[1])
  if (!radial) return baseColor
  return composite(
    { r: Number(radial[1]), g: Number(radial[2]), b: Number(radial[3]), a: Number(radial[4]) },
    baseColor,
  )
}

describe('R7C-01 统计面板四主题文字对比度达到 WCAG AA 4.5:1', () => {
  it('信息 / 战报 / 筛选文字在四主题达到 4.5:1', () => {
    const statsTop = (theme: ThemeKey): Rgb => {
      const raw = themeVar(theme, '--stats-panel-bg')
      const linear = raw.match(/linear-gradient\([^,]*,\s*(#[0-9a-fA-F]{6}|rgba?\([^)]*\))/)
      if (!linear) throw new Error(`无法解析 ${theme} --stats-panel-bg`)
      let stats = parseRgb(linear[1])
      const radial = raw.match(/radial-gradient\([^,]*,\s*(rgba?\([^)]*\))/)
      if (radial) stats = composite(parseRgb(radial[1]), stats)
      if (theme === 'classic' && stats.a < 1) {
        stats = composite(stats, parseRgb('#455726'))
      }
      return { ...stats, a: 1 }
    }
    const entries: Array<{
      selector: string
      surface: 'stats' | 'logBody' | 'logFilter' | 'strip'
    }> = [
      { selector: '.info-fields', surface: 'stats' },
      { selector: '.info-fields span', surface: 'stats' },
      { selector: '.info-fields b', surface: 'stats' },
      { selector: '.info-waiting', surface: 'stats' },
      { selector: '.log-head', surface: 'stats' },
      { selector: '.log-count', surface: 'stats' },
      { selector: '.panel-strip', surface: 'strip' },
      { selector: '.log-body', surface: 'logBody' },
      { selector: '.log-line.system', surface: 'logBody' },
      { selector: '.log-line.muted', surface: 'logBody' },
      { selector: '.log-filter', surface: 'logFilter' },
    ]
    const failures: string[] = []
    for (const theme of themeKeys) {
      const statsBg = statsTop(theme)
      const stripRaw = resolve(theme, ['.panel-strip'], 'background')
      const stripBg = stripRaw ? composite(parseRgb(stripRaw), statsBg) : statsBg
      const logRaw = resolve(theme, ['.log-body'], 'background')
      const logBg = logRaw ? composite(parseRgb(logRaw), statsBg) : statsBg
      const filterRaw = resolve(theme, ['.log-filter'], 'background')
      const filterBg = filterRaw ? composite(parseRgb(filterRaw), statsBg) : statsBg
      for (const entry of entries) {
        const raw = resolve(theme, [entry.selector], 'color')
        if (!raw) {
          failures.push(`${theme} ${entry.selector}: 缺少文字颜色`)
          continue
        }
        const fg = parseRgb(raw)
        const bg =
          entry.surface === 'stats'
            ? statsBg
            : entry.surface === 'strip'
              ? stripBg
              : entry.surface === 'logBody'
                ? logBg
                : filterBg
        const renderedFg = fg.a < 1 ? composite(fg, bg) : fg
        const ratio = contrastRatio(toHex(renderedFg), toHex(bg))
        if (ratio < CONTRAST_AA_NORMAL) {
          failures.push(`${theme} ${entry.selector}: ${toHex(renderedFg)} on ${toHex(bg)} = ${ratio.toFixed(2)}`)
        }
      }
    }
    expect(failures).toEqual([])
  })
})

describe('R7C-02 输入框占位文字四主题对比度达到 WCAG AA 4.5:1', () => {
  it('联机大厅房间码 / 昵称输入框占位文字达到 4.5:1', () => {
    const failures: string[] = []
    for (const theme of themeKeys) {
      const modal = modalBrightest(themeCss[theme])
      const inputRaw = resolve(theme, ['.online-join input'], 'background')
      if (!inputRaw) throw new Error(`${theme} 缺少 .online-join input 背景`)
      const inputBg = composite(parseRgb(inputRaw), modal)
      const placeholderRaw = resolve(theme, ['.online-join input::placeholder'], 'color')
      if (!placeholderRaw) throw new Error(`${theme} 缺少 .online-join input::placeholder 颜色`)
      const fg = composite(parseRgb(placeholderRaw), inputBg)
      const ratio = contrastRatio(toHex(fg), toHex(inputBg))
      if (ratio < CONTRAST_AA_NORMAL) {
        failures.push(`${theme}: ${toHex(fg)} on ${toHex(inputBg)} = ${ratio.toFixed(2)}`)
      }
    }
    expect(failures).toEqual([])
  })

  it('评论框 / 联机聊天输入占位文字达到 4.5:1', () => {
    const failures: string[] = []
    const sceneBase = parseRgb('#2c3b19')
    for (const theme of themeKeys) {
      const commentRaw = resolve(theme, ['.comment-box'], 'background')
      if (!commentRaw) throw new Error(`${theme} 缺少 .comment-box 背景`)
      const commentTop = parseRgb(commentRaw)
      const commentBg = commentTop.a < 1 ? composite(commentTop, sceneBase) : commentTop
      const chatInputRaw =
        resolve(theme, ['.comment-box .chat-input input', '.chat-input input'], 'background')
      const chatInputBg = chatInputRaw ? composite(parseRgb(chatInputRaw), commentBg) : commentBg
      const checks: Array<{ name: string; selectors: string[]; bg: Rgb }> = [
        { name: '评论 textarea placeholder', selectors: ['.comment-box textarea::placeholder'], bg: commentBg },
        {
          name: '聊天输入 placeholder',
          selectors: ['.comment-box .chat-input input::placeholder', '.chat-input input::placeholder'],
          bg: chatInputBg,
        },
      ]
      for (const check of checks) {
        const raw = resolve(theme, check.selectors, 'color')
        if (!raw) continue
        const fg = composite(parseRgb(raw), check.bg)
        const ratio = contrastRatio(toHex(fg), toHex(check.bg))
        if (ratio < CONTRAST_AA_NORMAL) {
          failures.push(`${theme} ${check.name}: ${toHex(fg)} on ${toHex(check.bg)} = ${ratio.toFixed(2)}`)
        }
      }
    }
    expect(failures).toEqual([])
  })
})

describe('R7C-03 评论 / 聊天徽标与次要文字四主题对比度达到 WCAG AA 4.5:1', () => {
  it('评论框标签 / 字数、聊天空态提示与页签达到 4.5:1', () => {
    const failures: string[] = []
    const sceneBase = parseRgb('#2c3b19')
    const entries: Array<{ name: string; selectors: string[] }> = [
      { name: '评论徽标', selectors: ['.comment-badge'] },
      { name: '评论字数', selectors: ['.comment-count'] },
      { name: '未选中聊天页签', selectors: ['.comment-box .chat-tab', '.chat-tab'] },
      { name: '聊天页签提示', selectors: ['.comment-box .chat-tab-hint', '.chat-tab-hint'] },
      { name: '聊天空态提示', selectors: ['.comment-box .chat-empty', '.chat-empty'] },
    ]
    for (const theme of themeKeys) {
      const commentRaw = resolve(theme, ['.comment-box'], 'background')
      if (!commentRaw) throw new Error(`${theme} 缺少评论框背景`)
      const top = parseRgb(commentRaw)
      const bg = top.a < 1 ? composite(top, sceneBase) : top
      for (const entry of entries) {
        const raw = resolve(theme, entry.selectors, 'color')
        if (!raw) throw new Error(`${theme} 缺少 ${entry.name} 颜色`)
        const color = parseRgb(raw)
        const rendered = color.a < 1 ? composite(color, bg) : color
        const ratio = contrastRatio(toHex(rendered), toHex(bg))
        if (ratio < CONTRAST_AA_NORMAL) {
          failures.push(`${theme} ${entry.name}: ${toHex(rendered)} on ${toHex(bg)} = ${ratio.toFixed(2)}`)
        }
      }
    }
    expect(failures).toEqual([])
  })
})
