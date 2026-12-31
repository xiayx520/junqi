// 键盘事件通用判断辅助

export interface KeyboardLikeEvent {
  key?: string
  keyCode?: number
  nativeEvent?: { isComposing?: boolean }
}

/**
 * 判断本次 Enter 是否来自中文输入法（IME）组合态：
 * 组合态下按 Enter 只是上屏候选词，不能触发提交 / 发送。
 * 兼容 React 合成事件与原生 KeyboardEvent。
 */
export function isCompositionEnter(event: KeyboardLikeEvent): boolean {
  if (event.key !== 'Enter') return false
  if (event.nativeEvent?.isComposing) return true
  // 部分浏览器在组合态派发的 keydown keyCode 为 229
  if (event.keyCode === 229) return true
  return false
}
