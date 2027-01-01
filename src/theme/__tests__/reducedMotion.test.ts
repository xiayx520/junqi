/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolveAnimationLevel } from '../applyVisualSettings'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('系统减少动态偏好映射', () => {
  it('默认 full 在系统开启减少动态时落到 reduced', () => {
    expect(resolveAnimationLevel('full', true)).toBe('reduced')
  })

  it('系统未开启减少动态时保持 full', () => {
    expect(resolveAnimationLevel('full', false)).toBe('full')
  })

  it('用户已选择 reduced 时不被系统偏好覆盖', () => {
    expect(resolveAnimationLevel('reduced', true)).toBe('reduced')
    expect(resolveAnimationLevel('reduced', false)).toBe('reduced')
  })
})

describe('R2C-04 WAAPI 棋子位移动画消费实际动画档位', () => {
  it('Board 按 resolveAnimationLevel + 系统偏好 + 低性能模式判定 motionReduced 并传给棋子', () => {
    const board = read('../../components/Board.tsx')
    expect(board).toContain('resolveAnimationLevel')
    expect(board).toContain('prefersReducedMotion')
    expect(board).toMatch(/resolveAnimationLevel\(settings\.animationLevel,\s*prefersReducedMotion\(\)\)/)
    expect(board).toMatch(/motionReduced\s*=\s*[\s\S]*?settings\.lowPerformanceMode/)
    expect(board).toContain('reducedMotion={motionReduced}')
    expect(board).toMatch(/const travelMs = motionReduced \? 0 : travelDuration/)
    expect(board).toMatch(/const duration = motionReduced \? 450 : 1200/)
  })

  it('PieceView 在 reducedMotion 下跳过 element.animate 并直接落位（含抵达后隐藏）', () => {
    const piece = read('../../components/PieceView.tsx')
    const effectStart = piece.indexOf('useLayoutEffect(() => {', piece.indexOf('const elementRef'))
    const animateIndex = piece.indexOf('element.animate(', effectStart)
    expect(effectStart).toBeGreaterThan(-1)
    expect(animateIndex).toBeGreaterThan(effectStart)
    const guardIndex = piece.indexOf('if (reducedMotion)', effectStart)
    expect(guardIndex).toBeGreaterThan(effectStart)
    expect(guardIndex).toBeLessThan(animateIndex)
    const guard = piece.slice(guardIndex, animateIndex)
    expect(guard).toContain('travelKeyRef.current = current.key')
    expect(guard).toContain('hideOnArrive')
  })
})
