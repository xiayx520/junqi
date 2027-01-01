// 键盘事件通用判断辅助

export interface KeyboardLikeEvent {
  key?: string
  keyCode?: number
  isComposing?: boolean
  nativeEvent?: { isComposing?: boolean }
}

/**
 * 判断键盘事件是否发生在中文输入法（IME）组合态：
 * 兼容 React 合成事件与原生 KeyboardEvent（isComposing / keyCode 229）。
 */
export function isCompositionKey(event: KeyboardLikeEvent): boolean {
  return Boolean(event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229)
}

/**
 * 判断本次 Enter 是否来自中文输入法（IME）组合态：
 * 组合态下按 Enter 只是上屏候选词，不能触发提交 / 发送。
 * 兼容 React 合成事件与原生 KeyboardEvent。
 */
export function isCompositionEnter(event: KeyboardLikeEvent): boolean {
  if (event.key !== 'Enter') return false
  return isCompositionKey(event)
}
