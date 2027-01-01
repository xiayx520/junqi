/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('R1C-04 复盘快捷键：输入控件放行，空格不抢占交互控件激活，方向键避让 tablist', () => {
  it('App 的复盘 keydown 处理器保留文本输入过滤、空格交互控件过滤与方向键键盘控件过滤', () => {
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

    // 方向键与空格快捷键分支仍存在
    expect(handler).toMatch(/event\.key === 'ArrowLeft'/)
    expect(handler).toMatch(/event\.key === 'ArrowRight'/)
    expect(handler).toMatch(/state\.setReplayIndex\(/)
    expect(handler).toMatch(/event\.key === ' ' \|\| event\.code === 'Space'/)
    expect(handler).toMatch(/state\.toggleAutoPlay\(\)/)

    const spaceIndex = handler.indexOf("event.key === ' ' || event.code === 'Space'")
    const arrowIndex = handler.indexOf("event.key === 'ArrowLeft'")
    expect(spaceIndex).toBeGreaterThan(-1)
    expect(arrowIndex).toBeGreaterThan(-1)
    const spaceBranch = handler.slice(spaceIndex)
    // 空格分支跳过按钮 / 链接 / tab / radio 等交互控件，让 Space 走控件原生激活
    expect(spaceBranch).toMatch(/closest\(/)
    expect(spaceBranch).toMatch(/button/)
    expect(spaceBranch).toMatch(/role="tab"/)
    expect(spaceBranch).toMatch(/role="checkbox"/)
    // 方向键分支不整体排除按钮（点击复盘工具栏按钮后仍可步进），但避让 tablist / slider 等方向键控件
    const arrowBranch = handler.slice(arrowIndex, spaceIndex)
    expect(arrowBranch).not.toMatch(/closest\([\s\S]*'button/)
    expect(arrowBranch).toMatch(/role="tablist"/)
    expect(arrowBranch).toMatch(/role="tab"/)
    expect(arrowBranch).toMatch(/role="slider"/)
  })
})
