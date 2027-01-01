/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('R2C-01 单帧复盘自动播放按钮禁用', () => {
  it('SideActions 自动播放按钮在时间线不足两帧时带 disabled 属性并保留 is-disabled 样式类', () => {
    const src = read('../../components/SideActions.tsx')
    const buttons = [...src.matchAll(/<button\b[\s\S]*?\n\s*>/g)]
      .map((match) => match[0])
      .filter((tag) => tag.includes('toggleAutoPlay()'))
    expect(buttons.length).toBeGreaterThanOrEqual(2)
    for (const button of buttons) {
      expect(button).toMatch(/disabled=\{!canReplay(Timeline)?\}/)
      expect(button).toContain('is-disabled')
    }
  })
})

describe('R2C-03 长按标记 longPressFired 复位', () => {
  const board = read('../../components/Board.tsx')

  it('handleNodePointerCancel 复位 longPressFired', () => {
    const start = board.indexOf('const handleNodePointerCancel = useCallback(() => {')
    expect(start).toBeGreaterThan(-1)
    const end = board.indexOf('}, [clearLongPress])', start)
    expect(end).toBeGreaterThan(start)
    expect(board.slice(start, end)).toContain('longPressFired.current = false')
  })

  it('标记面板 onClose / onSelect / onClear 均复位 longPressFired', () => {
    const handlers = [...board.matchAll(/onSelect=\{\(mark\) => \{[\s\S]*?\n\s*\}\}/g)]
    expect(handlers.length).toBeGreaterThanOrEqual(2)
    for (const match of handlers) {
      expect(match[0]).toContain('longPressFired.current = false')
    }
    const clears = [...board.matchAll(/onClear=\{\(\) => \{[\s\S]*?\n\s*\}\}/g)]
    expect(clears.length).toBeGreaterThanOrEqual(2)
    for (const match of clears) {
      expect(match[0]).toContain('longPressFired.current = false')
    }
    const closes = [...board.matchAll(/onClose=\{\(\) => \{[\s\S]*?\n\s*\}\}/g)]
    expect(closes.length).toBeGreaterThanOrEqual(2)
    for (const match of closes) {
      expect(match[0]).toContain('longPressFired.current = false')
    }
  })

  it('pointerup 不无条件复位 longPressFired，避免长按抬手后紧接的 click 被放行', () => {
    const start = board.indexOf('const handleNodePointerUp = useCallback(')
    expect(start).toBeGreaterThan(-1)
    const end = board.indexOf('const handleNodePointerCancel', start)
    expect(end).toBeGreaterThan(start)
    expect(board.slice(start, end)).not.toContain('longPressFired.current = false')
  })
})

describe('R2C-05 useDialogFocus 兼容 portal 标记面板', () => {
  const hook = read('../useDialogFocus.ts')

  it('场景通过 document.querySelector(.scene) 定位，门户浮层逐子节点 inert 并跳过 Toast', () => {
    expect(hook).not.toContain("root?.closest('.scene')")
    expect(hook).toMatch(/document\.querySelector<HTMLElement>\('\.scene'\)/)
    expect(hook).toContain('scene.contains(root)')
    expect(hook).not.toContain('inertElement(scene)')
    expect(hook).toContain("classList?.contains('toast')")
  })

  it('清理时恢复 inert 原有状态而不是无条件清除', () => {
    expect(hook).toContain('wasInert')
    expect(hook).toContain('element.inert = wasInert')
    expect(hook).not.toMatch(/\.inert\s*=\s*false/)
  })
})
