/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('R1C-04 复盘全局空格快捷键不劫持交互控件', () => {
  it('App 的复盘 keydown 处理器应忽略按钮/链接等可交互控件目标', () => {
    const src = read('../../App.tsx')
    const start = src.indexOf('const handleKeyDown = (event: KeyboardEvent) => {')
    expect(start).toBeGreaterThan(-1)
    const end = src.indexOf("window.addEventListener('keydown', handleKeyDown)", start)
    expect(end).toBeGreaterThan(start)
    const handler = src.slice(start, end)

    // 保留原有输入框排除语义
    expect(handler).toMatch(/tag === 'INPUT'/)
    expect(handler).toMatch(/tag === 'TEXTAREA'/)
    expect(handler).toMatch(/tag === 'SELECT'/)
    expect(handler).toMatch(/target\.isContentEditable/)

    // 交互控件命中 closest 则直接放行
    const closestMatch = handler.match(/\.closest\(([\s\S]*?)\)/)
    expect(closestMatch, '复盘 keydown 处理器应使用 closest 识别交互控件').not.toBeNull()
    const selector = closestMatch![1]
    for (const item of [
      'button',
      'a[href]',
      '[role="button"]',
      'input',
      'textarea',
      'select',
      '[contenteditable]',
    ]) {
      expect(selector).toContain(item)
    }

    // 交互控件判断位于快捷键处理之前
    expect(handler.indexOf('.closest(')).toBeLessThan(handler.indexOf("event.key === 'ArrowLeft'"))
    expect(handler.indexOf('.closest(')).toBeLessThan(handler.indexOf("event.key === ' '"))

    // 方向键与空格快捷键行为保持不变
    expect(handler).toMatch(/event\.key === 'ArrowLeft'[\s\S]*state\.setReplayIndex\(state\.replayIndex - 1\)/)
    expect(handler).toMatch(/event\.key === 'ArrowRight'[\s\S]*state\.setReplayIndex\(state\.replayIndex \+ 1\)/)
    expect(handler).toMatch(/event\.key === ' ' \|\| event\.code === 'Space'[\s\S]*state\.toggleAutoPlay\(\)/)
  })
})
