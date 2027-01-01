import { describe, expect, it } from 'vitest'
import { isCompositionEnter, isCompositionKey } from '../keyboard'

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

describe('IME 组合态通用按键判断', () => {
  it('普通 Escape 不视为组合态，可继续关闭弹窗', () => {
    expect(isCompositionKey({ key: 'Escape' })).toBe(false)
  })

  it('isComposing / nativeEvent.isComposing / keyCode 229 均识别为组合态', () => {
    expect(isCompositionKey({ key: 'Escape', isComposing: true })).toBe(true)
    expect(isCompositionKey({ key: 'Escape', nativeEvent: { isComposing: true } })).toBe(true)
    expect(isCompositionKey({ key: 'Escape', keyCode: 229 })).toBe(true)
  })
})
