/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('R1C-06 应用内“减弱动画”停止两处无限脉冲动画', () => {
  it('无限循环的 clockPulse 选择器被 data-animation=reduced 规则关闭且列表项均带前缀', () => {
    const css = read('../../styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const blocks = [...css.matchAll(/([^{}]+)\{\s*animation:\s*none\s*!important;\s*\}/g)]
    const block = blocks.find((match) => match[1].includes('.player-card.active'))
    expect(block, '未找到减弱动画的 animation: none 规则').toBeDefined()
    const selectors = block![1]
      .split(',')
      .map((selector) => selector.trim())
      .filter(Boolean)
    expect(selectors.length).toBeGreaterThan(0)
    for (const selector of selectors) {
      expect(selector).toMatch(/^html\[data-animation='reduced'\]\s+.+/)
    }
    expect(
      selectors.some((selector) =>
        /^html\[data-animation='reduced'\]\s+\.mode-chip\.turn-clock\.urgent$/.test(selector),
      ),
    ).toBe(true)
    expect(
      selectors.some((selector) =>
        /^html\[data-animation='reduced'\]\s+\.online-dot\.connecting$/.test(selector),
      ),
    ).toBe(true)
  })
})
