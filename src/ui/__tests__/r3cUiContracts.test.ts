/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const cssBlock = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  return match?.[1] ?? ''
}

describe('R3C-01 移动端安全区只由场景统一预留', () => {
  const css = read('../../styles.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('.scene.mobile 显式 box-sizing:border-box 且与 .mobile-footer 不同时叠加 safe-area-inset-bottom', () => {
    const scene = cssBlock(css, '.scene.mobile')
    const footer = cssBlock(css, '.scene.mobile .mobile-footer')
    expect(scene).toMatch(/box-sizing:\s*border-box/)
    expect(scene).toContain('env(safe-area-inset-bottom)')
    expect(footer).not.toContain('env(safe-area-inset-bottom)')
    expect(footer).toMatch(/padding:\s*0 8px 6px/)
    expect(scene.includes('env(safe-area-inset-bottom)') && footer.includes('env(safe-area-inset-bottom)')).toBe(false)
  })
})

describe('R3C-04 棋盘长按 / 右键标记 liveNow 包含弹窗守卫', () => {
  const board = read('../../components/Board.tsx')

  it('startLongPress 与 handleContextMenu 的 liveNow 判定包含 modal === none', () => {
    const start = board.indexOf('const startLongPress = useCallback(')
    const end = board.indexOf('const handleNodePointerDown = useCallback(', start)
    const longPress = board.slice(start, end)
    expect(longPress.length).toBeGreaterThan(0)
    expect(longPress).toMatch(/modal\s*===\s*'none'/)

    const contextStart = board.indexOf('const handleContextMenu = useCallback(')
    const contextEnd = board.indexOf('const handleNodeEnter', contextStart)
    const contextMenu = board.slice(contextStart, contextEnd)
    expect(contextMenu.length).toBeGreaterThan(0)
    expect(contextMenu).toMatch(/modal\s*===\s*'none'/)
  })
})

describe('R3C-05 StepPanel 自动播放 effect 读取 modal 并在弹窗期间停排定时器', () => {
  const step = read('../../components/StepPanel.tsx')

  it('自动播放 effect 依赖含 modal 且守卫 modal !== none', () => {
    const guardStart = step.indexOf('if (!autoPlay || replayIndex === null')
    expect(guardStart).toBeGreaterThan(-1)
    const effectStart = step.lastIndexOf('useEffect(() => {', guardStart)
    const depsStart = step.indexOf('}, [autoPlay, replayIndex, timelineLength, replaySpeed', guardStart)
    expect(effectStart).toBeGreaterThan(-1)
    expect(depsStart).toBeGreaterThan(effectStart)
    const effect = step.slice(effectStart, depsStart)
    expect(effect).toMatch(/modal\s*!==\s*'none'/)
    expect(effect).toMatch(/current\.modal\s*!==\s*'none'/)
    const depsLineEnd = step.indexOf('\n', depsStart)
    expect(step.slice(depsStart, depsLineEnd)).toContain('modal')
    expect(step.slice(0, effectStart)).toMatch(/useJunqi\(\(state\) => state\.modal\)/)
  })
})

describe('R3C-06 useDialogFocus portal 分支保留 Toast 可访问性', () => {
  const hook = read('../useDialogFocus.ts')

  it('portal 分支逐子节点 inert 并跳过 .toast，且不整场景 inert', () => {
    expect(hook).not.toContain('inertElement(scene)')
    const branchStart = hook.indexOf('} else {', hook.indexOf('if (scene.contains(root))'))
    expect(branchStart).toBeGreaterThan(-1)
    const branchEnd = hook.indexOf('\n      }', branchStart)
    expect(branchEnd).toBeGreaterThan(branchStart)
    const portalBranch = hook.slice(branchStart, branchEnd)
    expect(portalBranch).toContain('scene.children')
    expect(portalBranch).toContain("classList?.contains('toast')")
    expect(portalBranch).toContain('inertElement(el)')
  })
})
