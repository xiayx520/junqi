/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  graphemeLength,
  MAX_COMMENT_LENGTH,
  MAX_INPUT_UTF16_UNITS,
  MAX_PLAYER_NAME_LENGTH,
  maxLengthForGraphemes,
  truncateGrapheme,
} from '../../lib/text'
import { CONTRAST_AA_NORMAL, contrastRatio } from '../contrast'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

type CssRule = { selectors: string[]; body: string }

// 只解析顶层规则：@media 等嵌套块整体跳过，避免把内部规则误当成顶层覆盖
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
        selectors: selectorText
          .split(',')
          .map((selector) => selector.replace(/\s+/g, ' ').trim()),
        body,
      })
    }
    index = cursor
  }
  return rules
}

const lastRuleBody = (rules: CssRule[], selector: string): string => {
  const matched = rules.filter((rule) => rule.selectors.includes(selector))
  return matched.length > 0 ? matched[matched.length - 1].body : ''
}

const colorOf = (body: string, prop: 'color' | 'background' = 'color'): string | null =>
  body.match(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*(#[0-9a-fA-F]{6})`))?.[1] ?? null

// 同一选择器可能有多条规则（如字号规则不带颜色），从后往前找最近一条声明了该属性的规则
const declaredColor = (
  rules: CssRule[],
  selector: string,
  prop: 'color' | 'background' = 'color',
): string | null => {
  const matched = rules.filter((rule) => rule.selectors.includes(selector))
  for (let index = matched.length - 1; index >= 0; index -= 1) {
    const value = colorOf(matched[index].body, prop)
    if (value) return value
  }
  return null
}

// 带肤色修饰的 ZWJ 家庭 emoji 单个字素占 19 个 UTF-16 码元
const SKIN_FAMILY =
  '\u{1F468}\u{1F3FD}\u200D\u{1F469}\u{1F3FD}\u200D\u{1F467}\u{1F3FD}\u200D\u{1F466}\u{1F3FD}'

describe('R5C-01 / R6C-02 maxLength 仅作防滥用码元上限，字素截断以 truncateGrapheme 为准', () => {
  it('叠加组合符字素可达 65+ 码元，不再假设单个字素有固定码元上界', () => {
    expect(graphemeLength(SKIN_FAMILY)).toBe(1)
    expect(SKIN_FAMILY.length).toBe(19)
    const stacked = 'a' + '\u0301'.repeat(64)
    expect(graphemeLength(stacked)).toBe(1)
    expect(stacked.length).toBe(65)
    expect(MAX_INPUT_UTF16_UNITS).toBeGreaterThanOrEqual(520)
  })

  it('8 个昵称字素与 200 个评论字素的防滥用 maxLength 不小于实际码元长度', () => {
    const eight = SKIN_FAMILY.repeat(MAX_PLAYER_NAME_LENGTH)
    expect(graphemeLength(eight)).toBe(MAX_PLAYER_NAME_LENGTH)
    expect(truncateGrapheme(eight, MAX_PLAYER_NAME_LENGTH)).toBe(eight)
    expect(maxLengthForGraphemes(MAX_PLAYER_NAME_LENGTH)).toBeGreaterThanOrEqual(eight.length)

    const comment = SKIN_FAMILY.repeat(MAX_COMMENT_LENGTH)
    expect(graphemeLength(comment)).toBe(MAX_COMMENT_LENGTH)
    expect(truncateGrapheme(comment, MAX_COMMENT_LENGTH)).toBe(comment)
    expect(maxLengthForGraphemes(MAX_COMMENT_LENGTH)).toBeGreaterThanOrEqual(comment.length)

    const stacked = 'a' + '\u0301'.repeat(64)
    expect(maxLengthForGraphemes(MAX_PLAYER_NAME_LENGTH)).toBeGreaterThanOrEqual(
      stacked.repeat(MAX_PLAYER_NAME_LENGTH).length,
    )
    expect(maxLengthForGraphemes(MAX_COMMENT_LENGTH)).toBeGreaterThanOrEqual(
      stacked.repeat(MAX_COMMENT_LENGTH).length,
    )
  })
})

describe('R5C-02 弹窗输入框 Escape 处理', () => {
  const modals = read('../../components/Modals.tsx')
  const hook = read('../useDialogFocus.ts')

  const textInputTags = () =>
    [...modals.matchAll(/<input\b[\s\S]*?\/>/g)]
      .map((match) => match[0])
      .filter(
        (tag) => !/type="(?:file|checkbox|radio|hidden)"/.test(tag) && !/\bhidden\b/.test(tag),
      )

  it('useDialogFocus 仍放行可编辑控件 Escape，由控件自身处理', () => {
    expect(hook).toMatch(/isEditableEscapeTarget\(event\.target\)/)
  })

  it('Modals 所有文本输入框都在自身处理 Escape', () => {
    const tags = textInputTags()
    expect(tags.length).toBeGreaterThanOrEqual(7)
    const unhandled = tags
      .filter((tag) => !tag.includes("event.key === 'Escape'"))
      .map((tag) => tag.match(/placeholder="([^"]+)"/)?.[1] ?? tag.slice(0, 80))
    expect(unhandled).toEqual([])
  })

  it('通用弹窗输入框 Escape 走 state.closeModal()，与弹窗 onClose 同路径', () => {
    const closeEscapes = textInputTags().filter(
      (tag) => tag.includes("event.key === 'Escape'") && tag.includes('state.closeModal()'),
    )
    expect(closeEscapes.length).toBeGreaterThanOrEqual(4)
  })

  it('NameEditor Escape 取消编辑并通过 closeModal 关闭，避免 blur 写回未确认名字', () => {
    const start = modals.indexOf('function NameEditor')
    expect(start).toBeGreaterThan(-1)
    const end = modals.indexOf('export function SettingsModal', start)
    expect(end).toBeGreaterThan(start)
    const nameEditor = modals.slice(start, end)
    expect(nameEditor).toContain("event.key === 'Escape'")
    expect(nameEditor).toMatch(/skipBlurSave\.current\s*=\s*true/)
    expect(nameEditor).toMatch(/onBlur[\s\S]*skipBlurSave\.current/)
    expect(nameEditor).toMatch(/closeModal\(\)/)
  })
})

describe('R5C-03 主题快捷聊天子控件与弹窗列表文字对比度', () => {
  const baseRules = parseTopLevelRules(read('../../styles.css'))
  const themeRules = {
    chibiAcademy: parseTopLevelRules(read('../../theme/themes/chibiAcademy.css')),
    fieldHQ: parseTopLevelRules(read('../../theme/themes/fieldHQ.css')),
    inkLegion: parseTopLevelRules(read('../../theme/themes/inkLegion.css')),
  }
  const modalSelectors = [
    '.replay-meta',
    '.replay-empty',
    '.layout-info span',
    '.layout-info .layout-last-used',
    '.online-status',
  ]
  const quickSelectors = ['.quick-phrase-list button', '.quick-phrase-dot']
  const effectiveColor = (theme: keyof typeof themeRules, selector: string): string | null => {
    const themed = declaredColor(themeRules[theme], `html[data-theme='${theme}'] ${selector}`)
    return themed ?? declaredColor(baseRules, selector)
  }

  it('chibi 快捷聊天子控件在青蓝面板上达到 AA', () => {
    for (const selector of quickSelectors) {
      const fg = effectiveColor('chibiAcademy', selector)
      expect(fg, `${selector} 缺少颜色`).toBeTruthy()
      for (const bg of ['#68c6d4', '#3d92bd']) {
        expect(
          contrastRatio(fg!, bg),
          `chibi ${selector}: ${fg} on ${bg}`,
        ).toBeGreaterThanOrEqual(CONTRAST_AA_NORMAL)
      }
    }
    const close = effectiveColor('chibiAcademy', '.quick-chat-close')
    expect(contrastRatio(close!, '#526230')).toBeGreaterThanOrEqual(CONTRAST_AA_NORMAL)
    const closeHover = effectiveColor('chibiAcademy', '.quick-chat-close:hover')
    expect(contrastRatio(closeHover!, '#526230')).toBeGreaterThanOrEqual(CONTRAST_AA_NORMAL)
    const phraseHover = effectiveColor('chibiAcademy', '.quick-phrase-list button:hover')
    expect(contrastRatio(phraseHover!, '#6caccd')).toBeGreaterThanOrEqual(CONTRAST_AA_NORMAL)
    const emojiButton = lastRuleBody(
      themeRules.chibiAcademy,
      "html[data-theme='chibiAcademy'] .quick-emoji-row button",
    )
    expect(emojiButton).toMatch(/background:/)
  })

  it('chibi 弹窗列表 / 空态 / 状态文字在 --modal-bg 最亮处（含径向提亮合成）达到 AA', () => {
    for (const selector of modalSelectors) {
      const fg = effectiveColor('chibiAcademy', selector)
      expect(fg, `${selector} 缺少颜色`).toBeTruthy()
      expect(
        contrastRatio(fg!, '#3d788f'),
        `chibi ${selector}: ${fg} on #3d788f`,
      ).toBeGreaterThanOrEqual(CONTRAST_AA_NORMAL)
    }
  })

  it('fieldHQ / inkLegion 同类选择器低于 AA 的一并补齐', () => {
    const modalBg: Record<'fieldHQ' | 'inkLegion', string> = {
      fieldHQ: '#535f53',
      inkLegion: '#575145',
    }
    const quickBg: Record<'fieldHQ' | 'inkLegion', string> = {
      fieldHQ: '#3f4b44',
      inkLegion: '#3d3a32',
    }
    for (const theme of ['fieldHQ', 'inkLegion'] as const) {
      const close = effectiveColor(theme, '.quick-chat-close')
      expect(contrastRatio(close!, '#526230'), `${theme} .quick-chat-close`).toBeGreaterThanOrEqual(
        CONTRAST_AA_NORMAL,
      )
      for (const selector of quickSelectors) {
        const fg = effectiveColor(theme, selector)
        expect(
          contrastRatio(fg!, quickBg[theme]),
          `${theme} ${selector}: ${fg} on ${quickBg[theme]}`,
        ).toBeGreaterThanOrEqual(CONTRAST_AA_NORMAL)
      }
      for (const selector of modalSelectors) {
        const fg = effectiveColor(theme, selector)
        expect(
          contrastRatio(fg!, modalBg[theme]),
          `${theme} ${selector}: ${fg} on ${modalBg[theme]}`,
        ).toBeGreaterThanOrEqual(CONTRAST_AA_NORMAL)
      }
    }
  })
})

describe('R5C-04 移动端安全区补齐', () => {
  const rules = parseTopLevelRules(read('../../styles.css'))

  it('移动端 Toast 宽度扣除左右安全区', () => {
    const body = lastRuleBody(rules, '.scene.mobile .toast')
    expect(body).toContain('env(safe-area-inset-top')
    expect(body).toMatch(
      /max-width:\s*calc\(100vw - 24px - env\(safe-area-inset-left\) - env\(safe-area-inset-right\)\)/,
    )
  })

  it('移动端标记层、标记面板与弹窗高度扣除安全区', () => {
    const layer = lastRuleBody(rules, '.mobile-mark-layer')
    expect(layer).toContain('position: fixed')
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(layer).toContain(`env(safe-area-inset-${side})`)
    }
    const picker = lastRuleBody(rules, '.mobile-mark-layer .mark-picker')
    expect(picker).toMatch(
      /max-height:\s*calc\(100dvh - 32px - env\(safe-area-inset-top\) - env\(safe-area-inset-bottom\)\)/,
    )
    const modal = lastRuleBody(rules, '.scene.mobile .modal')
    expect(modal).toMatch(
      /max-height:\s*calc\(100dvh - 16px - env\(safe-area-inset-top\) - env\(safe-area-inset-bottom\)\)/,
    )
  })
})

describe('R5C-05 长按计时器回调校验棋子落点与走子步数', () => {
  const board = read('../../components/Board.tsx')

  it('启动时记录 moveCount，回调触发前确认棋子仍在原落点且未发生新走子', () => {
    const start = board.indexOf('longPressTimer.current = window.setTimeout(() => {')
    expect(start).toBeGreaterThan(-1)
    const end = board.indexOf('}, 460)', start)
    expect(end).toBeGreaterThan(start)
    const callback = board.slice(start, end)
    expect(callback).toMatch(/useJunqi\.getState\(\)/)
    expect(callback).toMatch(/latest\.game\?\.board\[nodeId\]\?\.id\s*===\s*piece\.id/)
    expect(callback).toMatch(/latest\.game\?\.moveCount\s*===\s*pieceMoveCount/)
    expect(callback).toMatch(/pressOrigin\.current = null/)
    const fnStart = board.lastIndexOf('const startLongPress', start)
    expect(fnStart).toBeGreaterThan(-1)
    expect(board.slice(fnStart, start)).toMatch(/const pieceMoveCount = currentGame\?\.moveCount/)
  })
})
