import { describe, expect, it } from 'vitest'
import { isCompositionEnter } from '../keyboard'

describe('IME 组合态 Enter 判断', () => {
  it('普通 Enter 不拦截', () => {
    expect(isCompositionEnter({ key: 'Enter' })).toBe(false)
  })

  it('输入法组合态（isComposing）的 Enter 拦截', () => {
    expect(
      isCompositionEnter({ key: 'Enter', nativeEvent: { isComposing: true } }),
    ).toBe(true)
  })

  it('keyCode 229 视为组合态', () => {
    expect(isCompositionEnter({ key: 'Enter', keyCode: 229 })).toBe(true)
  })

  it('非 Enter 键不受影响', () => {
    expect(
      isCompositionEnter({ key: 'a', nativeEvent: { isComposing: true } }),
    ).toBe(false)
    expect(isCompositionEnter({ key: 'Escape' })).toBe(false)
  })
})
