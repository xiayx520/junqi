/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  graphemeLength,
  MAX_COMMENT_LENGTH,
  MAX_PLAYER_NAME_LENGTH,
  maxLengthForGraphemes,
  truncateGrapheme,
} from '../../lib/text'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const cssBlock = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  return match?.[1] ?? ''
}

const zIndex = (block: string): number | null => {
  const match = block.match(/z-index:\s*(\d+)/)
  return match ? Number(match[1]) : null
}

describe('R4C-01 标记弹窗守卫与移动端标记层层级', () => {
  const board = read('../../components/Board.tsx')
  const css = read('../../styles.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('长按计时器回调触发前重新读取 store，弹窗 / 交接 / 暂停 / 终局期间不打开标记面板', () => {
    const start = board.indexOf('longPressTimer.current = window.setTimeout(() => {')
    expect(start).toBeGreaterThan(-1)
    const end = board.indexOf('}, 460)', start)
    expect(end).toBeGreaterThan(start)
    const callback = board.slice(start, end)
    expect(callback).toMatch(/useJunqi\.getState\(\)/)
    expect(callback).toMatch(/modal\s*===\s*'none'/)
    expect(callback).toMatch(/handoff/)
    expect(callback).toMatch(/paused/)
    expect(callback).toMatch(/winner/)
  })

  it('markResetKey 纳入 modal，弹窗打开时关闭已打开的标记面板', () => {
    const keyStart = board.indexOf('const markResetKey = [')
    expect(keyStart).toBeGreaterThan(-1)
    const keyEnd = board.indexOf('].join', keyStart)
    expect(keyEnd).toBeGreaterThan(keyStart)
    expect(board.slice(keyStart, keyEnd)).toMatch(/\bmodal\b/)
  })

  it('移动端标记层层级低于弹窗遮罩作为兜底', () => {
    const mobileZ = zIndex(cssBlock(css, '.mobile-mark-layer'))
    const modalZ = zIndex(cssBlock(css, '.modal-backdrop'))
    expect(mobileZ).not.toBeNull()
    expect(modalZ).not.toBeNull()
    expect(mobileZ!).toBeLessThan(modalZ!)
  })
})

describe('R4C-04 弹窗捕获态 Escape 放行可编辑控件', () => {
  const hook = read('../useDialogFocus.ts')
  const modals = read('../../components/Modals.tsx')

  it('布局 / 对局重命名输入框保留 Escape 取消处理', () => {
    const escapes = [...modals.matchAll(/if \(event\.key === 'Escape'\)/g)]
    expect(escapes.length).toBeGreaterThanOrEqual(2)
  })

  it('Escape 分支放行 defaultPrevented 与可编辑控件（input / textarea / contenteditable）', () => {
    const start = hook.indexOf("if (event.key === 'Escape') {")
    expect(start).toBeGreaterThan(-1)
    // 用下一个按键分支定位结束，避免依赖 return 的换行 / 缩进格式（兼容 LF / CRLF 与单行早退）
    const nextBranch = hook.indexOf("if (event.key !== 'Tab'", start)
    const end = nextBranch > start ? nextBranch : hook.length
    const branch = hook.slice(start, end)
    expect(branch.trim().length).toBeGreaterThan(0)
    expect(branch).toMatch(/defaultPrevented/)
    expect(branch).toMatch(/isCompositionKey/)
    expect(branch).toMatch(/isEditableEscapeTarget/)
    expect(branch).toMatch(/return/)
    expect(hook).toMatch(/INPUT|TEXTAREA|isContentEditable/)
    expect(hook).toMatch(/checkbox|radio/)
  })
})

describe('R4C-05 昵称 / 布局 / 复盘 / 聊天评论按字素上限处理', () => {
  const modals = read('../../components/Modals.tsx')
  const chat = read('../../components/ChatPanel.tsx')
  const family = '👨‍👩‍👧‍👦'

  it('graphemeLength 与 truncateGrapheme 同口径，maxLengthForGraphemes 给出码元上界', () => {
    expect(graphemeLength(family)).toBe(1)
    expect(graphemeLength('hello world')).toBe(11)
    const eight = family.repeat(MAX_PLAYER_NAME_LENGTH)
    expect(truncateGrapheme(eight, MAX_PLAYER_NAME_LENGTH)).toBe(eight)
    expect(maxLengthForGraphemes(MAX_PLAYER_NAME_LENGTH)).toBeGreaterThanOrEqual(eight.length)
    expect(maxLengthForGraphemes(MAX_COMMENT_LENGTH)).toBeGreaterThanOrEqual(
      family.repeat(MAX_COMMENT_LENGTH).length,
    )
  })

  it('Modals 不再以裸 UTF-16 maxLength 8/20/24 限制字素输入，并按字素截断归一化', () => {
    const rawNumbers = [...modals.matchAll(/maxLength=\{(\d+)\}/g)].map((match) => match[1])
    expect(rawNumbers).not.toContain('8')
    expect(modals).not.toMatch(/maxLength=\{LAYOUT_NAME_MAX_LENGTH\}/)
    expect(modals).not.toMatch(/maxLength=\{REPLAY_NAME_MAX_LENGTH\}/)
    expect(modals).toContain('maxLength={maxLengthForGraphemes(MAX_PLAYER_NAME_LENGTH)}')
    expect(modals).toContain('maxLength={maxLengthForGraphemes(LAYOUT_NAME_MAX_LENGTH)}')
    expect(modals).toContain('maxLength={maxLengthForGraphemes(REPLAY_NAME_MAX_LENGTH)}')
    expect(modals.match(/truncateGrapheme\(/g)?.length ?? 0).toBeGreaterThanOrEqual(6)
  })

  it('ChatPanel 聊天 / 评论 maxLength 放宽为字素上界，计数使用字素数', () => {
    expect(chat).not.toMatch(/maxLength=\{200\}/)
    expect(chat).not.toMatch(/maxLength=\{MAX_COMMENT_LENGTH\}/)
    expect(chat).not.toContain('Math.min(comment.length, MAX_COMMENT_LENGTH)')
    expect(chat).toContain('maxLength={maxLengthForGraphemes(MAX_COMMENT_LENGTH)}')
    expect(chat).toContain('graphemeLength(comment)')
    expect(chat).toMatch(/truncateGrapheme\(event\.target\.value, MAX_COMMENT_LENGTH\)/)
  })
})

describe('R4C-06 fixed / absolute 浮层安全区预留', () => {
  const css = read('../../styles.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('移动端抽屉 / 关闭钮 / 弹窗遮罩 / 快捷表情浮层叠加对应安全区', () => {
    const stats = cssBlock(css, '.scene.mobile.show-stats .stats-panel')
    const chat = cssBlock(css, '.scene.mobile.show-chat .comment-box')
    const close = cssBlock(css, '.scene.mobile .mobile-sheet-close')
    const backdrop = cssBlock(css, '.scene.mobile .modal-backdrop')
    const quickChat = cssBlock(css, '.scene.mobile .quick-chat-panel')

    for (const block of [stats, chat]) {
      expect(block).toMatch(/position:\s*fixed/)
      expect(block).toContain('env(safe-area-inset-left)')
      expect(block).toContain('env(safe-area-inset-right)')
      expect(block).toContain('env(safe-area-inset-bottom)')
    }
    expect(close).toContain('env(safe-area-inset-right)')
    expect(close).toContain('env(safe-area-inset-top)')
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(backdrop).toContain(`env(safe-area-inset-${side})`)
    }
    expect(quickChat).toContain('env(safe-area-inset-left)')
    expect(quickChat).toContain('env(safe-area-inset-right)')
    expect(quickChat).toContain('env(safe-area-inset-bottom)')
  })
})
