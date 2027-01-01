/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('R1C-05 弹窗打开时 Toast 保留 aria-live 播报', () => {
  it('.toast.toast-modal-hidden 只做视觉隐藏，不用 display:none / visibility:hidden 移出无障碍树', () => {
    const css = read('../../styles.css')
    const match = css.match(/\.toast\.toast-modal-hidden\s*\{([^}]*)\}/)
    expect(match, '未找到 .toast.toast-modal-hidden 规则').not.toBeNull()
    const body = match![1]
    expect(body).not.toMatch(/display\s*:\s*none/)
    expect(body).not.toMatch(/visibility\s*:\s*hidden/)
    expect(body).toMatch(/opacity\s*:\s*0\b/)
    expect(body).toMatch(/pointer-events\s*:\s*none/)
    // 入场动画 toastIn 的 to { opacity: 1 } 会在前 200ms 覆盖 opacity:0，必须禁用动画避免瞬态可见
    expect(body).toMatch(/animation\s*:\s*none/)

    const toast = read('../../components/Toast.tsx')
    expect(toast).toContain('role="status"')
    expect(toast).toContain('aria-live="polite"')
    expect(toast).toContain('toast-modal-hidden')
  })
})
