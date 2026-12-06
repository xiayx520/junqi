// 按令牌做滑动窗口限流：短时间超过阈值的请求直接拒绝
export class SlidingWindowLimiter {
  private windows = new Map<string, number[]>()
  private readonly limit: number
  private readonly windowMs: number

  constructor(limit: number, windowMs: number) {
    this.limit = limit
    this.windowMs = windowMs
  }

  allow(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs
    const recent = (this.windows.get(key) ?? []).filter((time) => time > cutoff)
    if (recent.length >= this.limit) {
      this.windows.set(key, recent)
      return false
    }
    recent.push(now)
    this.windows.set(key, recent)
    return true
  }

  reset(key?: string) {
    if (key === undefined) this.windows.clear()
    else this.windows.delete(key)
  }
}
