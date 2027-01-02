/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('弹窗打开时 Toast 保持可见（toast-modal-open）', () => {
  it('.toast.toast-modal-open 只提升层级，不做视觉隐藏，仍保留 aria-live 播报', () => {
    const css = read('../../styles.css')
    const match = css.match(/\.toast\.toast-modal-open\s*\{([^}]*)\}/)
    expect(match, '未找到 .toast.toast-modal-open 规则').not.toBeNull()
    const body = match![1]
    expect(body).not.toMatch(/display\s*:\s*none/)
    expect(body).not.toMatch(/visibility\s*:\s*hidden/)
    expect(body).not.toMatch(/opacity\s*:\s*0\b/)
    expect(body).not.toMatch(/animation\s*:\s*none/)
    // 弹窗遮罩 z-index 为 300，toast 必须高于遮罩才能在弹窗打开时可见
    expect(body).toMatch(/z-index\s*:\s*400/)

    const toast = read('../../components/Toast.tsx')
    expect(toast).toContain('role="status"')
    expect(toast).toContain('aria-live="polite"')
    expect(toast).toContain('toast-modal-open')
    expect(toast).not.toContain('toast-modal-hidden')
  })
})
