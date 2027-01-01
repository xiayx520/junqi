// 按令牌做滑动窗口限流：短时间超过阈值的请求直接拒绝
export class SlidingWindowLimiter {
  private windows = new Map<string, number[]>()
  private lastCleanupAt = 0
  private readonly limit: number
  private readonly windowMs: number

  constructor(limit: number, windowMs: number) {
    this.limit = limit
    this.windowMs = windowMs
  }

  // 访问时按窗口周期顺带清理过期键，避免按身份派生的键无限累积
  private cleanupExpired(now: number) {
    if (now - this.lastCleanupAt < this.windowMs) return
    this.lastCleanupAt = now
    const cutoff = now - this.windowMs
    for (const [key, times] of this.windows) {
      const latest = times[times.length - 1]
      if (latest === undefined || latest <= cutoff) this.windows.delete(key)
    }
  }

  allow(key: string, now = Date.now()): boolean {
    this.cleanupExpired(now)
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
