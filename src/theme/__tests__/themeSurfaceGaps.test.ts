/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const THEMES = ['fieldHQ', 'chibiAcademy', 'inkLegion'] as const
const MARK_PICKER_PARTS = [
  'mark-picker-backdrop',
  'mark-picker',
  'mark-picker-head',
  'mark-picker-close',
  'mark-symbol-btn',
  'mark-bar-btn',
  'mark-rank-btn',
  'mark-clear',
] as const

const hasThemedSelector = (css: string, theme: string, className: string) =>
  new RegExp(`html\\[data-theme='${theme}'\\][^{]*\\.${className}\\b`).test(css)

describe('R1C-07 非经典主题补齐浮层皮肤覆盖', () => {
  it('fieldHQ / chibiAcademy / inkLegion 均为 mark-picker 及其子元素提供主题覆盖', () => {
    const missing: string[] = []
    for (const theme of THEMES) {
      const css = read(`../themes/${theme}.css`)
      for (const part of MARK_PICKER_PARTS) {
        if (!hasThemedSelector(css, theme, part)) missing.push(`${theme}: .${part}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('fieldHQ / chibiAcademy / inkLegion 均提供 dialogue-bubble 主题覆盖', () => {
    const missing: string[] = []
    for (const theme of THEMES) {
      const css = read(`../themes/${theme}.css`)
      if (!hasThemedSelector(css, theme, 'dialogue-bubble')) {
        missing.push(`${theme}: .dialogue-bubble`)
      }
    }
    expect(missing).toEqual([])
  })

  it('fieldHQ 的台词气泡文本也使用主题配色', () => {
    const css = read('../themes/fieldHQ.css')
    expect(hasThemedSelector(css, 'fieldHQ', 'dialogue-speaker')).toBe(true)
    expect(hasThemedSelector(css, 'fieldHQ', 'dialogue-text')).toBe(true)
  })
})
