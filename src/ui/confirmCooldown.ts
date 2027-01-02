// 破坏性操作二次确认的防双击冷却。
// 进入「再次点击确认」状态后极短时间内（双击手势内）的第二次点击不直接执行，
// 与投降按钮（SideActions）的 400ms 冷却口径一致。
export const CONFIRM_COOLDOWN_MS = 400

/** enteredAt 为进入确认态的时间戳；冷却期内返回 true，表示本次点击应被忽略。 */
export const confirmCooldownActive = (enteredAt: number, now = Date.now()): boolean =>
  enteredAt > 0 && now - enteredAt < CONFIRM_COOLDOWN_MS
