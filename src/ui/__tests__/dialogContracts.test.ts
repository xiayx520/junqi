/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('R1C-01 交接幕布不应被 Escape 直接关闭（暗棋热座隐私幕布）', () => {
  it('HandoffOverlay 的 useDialogFocus 必须显式禁用 Escape 关闭并 inert 背景', () => {
    const src = read('../../components/HandoffOverlay.tsx')
    const call = src.match(/useDialogFocus<HTMLDivElement>\(\{[\s\S]*?\n\s*\}\)/)
    expect(call, '未找到 HandoffOverlay 的 useDialogFocus 调用').not.toBeNull()
    expect(call![0]).toMatch(/closeOnEscape\s*:\s*false/)
    expect(call![0]).toMatch(/inertBackground\s*:\s*true/)
  })
})

describe('R1C-02 求和弹窗不阻塞背景聊天', () => {
  it('DrawModal 传 inertBackground={false} 时，useDialogFocus 的 Tab 处理不应强制把焦点拉回弹窗', () => {
    const modals = read('../../components/Modals.tsx')
    expect(modals).toMatch(/inertBackground=\{false\}/)

    const hook = read('../useDialogFocus.ts')
    const start = hook.indexOf('const handleKeyDown')
    const end = hook.indexOf("document.addEventListener('keydown', handleKeyDown, true)", start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const tabHandler = hook.slice(start, end)
    // 当 inertBackground=false 时，Tab 应允许移动到背景聊天输入
    expect(tabHandler).toContain('inertBackground')
  })

  it('ModalShell 非阻塞变体不拦截背景点击、不声明 aria-modal，CSS 允许点击穿透', () => {
    const modals = read('../../components/Modals.tsx')
    expect(modals).toContain('modal-backdrop-nonblocking')
    expect(modals).toMatch(/aria-modal=\{inertBackground \? 'true' : undefined\}/)

    const css = read('../../styles.css')
    expect(css).toMatch(/\.modal-backdrop-nonblocking\s*\{[^}]*pointer-events:\s*none/)
    expect(css).toMatch(/\.modal-backdrop-nonblocking \.modal\s*\{[^}]*pointer-events:\s*auto/)
  })

  it('标记面板保持原有焦点陷阱与背景 inert', () => {
    const src = read('../../components/PieceMark.tsx')
    const call = src.match(/useDialogFocus<HTMLDivElement>\(\{[\s\S]*?\n\s*\}\)/)
    expect(call, '未找到 MarkPicker 的 useDialogFocus 调用').not.toBeNull()
    expect(call![0]).toMatch(/inertBackground\s*:\s*true/)
  })
})

describe('R1C-03 调入弹窗的文件拖放区 role=button 无键盘激活处理', () => {
  it('ImportModal 的 .import-drop 按钮元素必须提供 Enter/Space 键盘处理或使用原生 button', () => {
    const src = read('../../components/Modals.tsx')
    const start = src.indexOf('className="import-drop"')
    expect(start).toBeGreaterThan(-1)
    const end = src.indexOf('>', start)
    const openTag = src.slice(src.lastIndexOf('<', start), end)
    const hasKeyboardHandler = /onKeyDown|onKeyPress|onKeyUp/.test(openTag)
    const isNativeButton = /^<button\b/.test(openTag.trim())
    expect(hasKeyboardHandler || isNativeButton).toBe(true)
  })
})
