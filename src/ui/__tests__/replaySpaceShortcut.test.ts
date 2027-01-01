/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('R1C-04 复盘快捷键仅排除文本输入类控件，点击按钮后仍可步进', () => {
  it('App 的复盘 keydown 处理器仅在文本输入 / 可编辑控件聚焦时放行', () => {
    const src = read('../../App.tsx')
    const start = src.indexOf('const handleKeyDown = (event: KeyboardEvent) => {')
    expect(start).toBeGreaterThan(-1)
    const end = src.indexOf("window.addEventListener('keydown', handleKeyDown)", start)
    expect(end).toBeGreaterThan(start)
    const handler = src.slice(start, end)

    expect(handler).toMatch(/tag === 'INPUT'/)
    expect(handler).toMatch(/tag === 'TEXTAREA'/)
    expect(handler).toMatch(/tag === 'SELECT'/)
    expect(handler).toMatch(/target\.isContentEditable/)

    // 不再把按钮 / 链接等交互控件整体排除，鼠标点击工具栏按钮后方向键与空格仍生效
    expect(handler).not.toMatch(/\.closest\(/)

    expect(handler).toMatch(/event\.key === 'ArrowLeft'[\s\S]*state\.setReplayIndex\(state\.replayIndex - 1\)/)
    expect(handler).toMatch(/event\.key === 'ArrowRight'[\s\S]*state\.setReplayIndex\(state\.replayIndex \+ 1\)/)
    expect(handler).toMatch(/event\.key === ' ' \|\| event\.code === 'Space'[\s\S]*state\.toggleAutoPlay\(\)/)
  })
})
