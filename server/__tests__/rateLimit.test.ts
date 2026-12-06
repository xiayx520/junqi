import { describe, expect, it } from 'vitest'
import { SlidingWindowLimiter } from '../rateLimit'

describe('令牌滑动窗口限流', () => {
  it('窗口内超过阈值拒绝，窗口结束后恢复', () => {
    const limiter = new SlidingWindowLimiter(3, 1000)
    expect(limiter.allow('a', 0)).toBe(true)
    expect(limiter.allow('a', 100)).toBe(true)
    expect(limiter.allow('a', 200)).toBe(true)
    expect(limiter.allow('a', 300)).toBe(false)
    // 不同令牌互不影响
    expect(limiter.allow('b', 300)).toBe(true)
    // 窗口滑过后旧请求不再计数
    expect(limiter.allow('a', 1201)).toBe(true)
  })
})
