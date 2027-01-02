import { describe, expect, it } from 'vitest'
import { CONFIRM_COOLDOWN_MS, confirmCooldownActive } from '../confirmCooldown'

describe('破坏性二次确认冷却', () => {
  it('冷却期内（双击手势内）的确认点击应被忽略', () => {
    const enteredAt = 1_000
    expect(confirmCooldownActive(enteredAt, enteredAt)).toBe(true)
    expect(confirmCooldownActive(enteredAt, enteredAt + CONFIRM_COOLDOWN_MS - 1)).toBe(true)
  })

  it('冷却期结束后允许确认执行', () => {
    const enteredAt = 1_000
    expect(confirmCooldownActive(enteredAt, enteredAt + CONFIRM_COOLDOWN_MS)).toBe(false)
    expect(confirmCooldownActive(enteredAt, enteredAt + CONFIRM_COOLDOWN_MS + 500)).toBe(false)
  })

  it('未进入确认态（时间戳为 0）时不算冷却', () => {
    expect(confirmCooldownActive(0, 1_000_000)).toBe(false)
  })

  it('冷却窗口与投降按钮的 400ms 口径一致', () => {
    expect(CONFIRM_COOLDOWN_MS).toBe(400)
  })
})
