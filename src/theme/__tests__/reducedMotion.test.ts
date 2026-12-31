import { describe, expect, it } from 'vitest'
import { resolveAnimationLevel } from '../applyVisualSettings'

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
