import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => element.offsetParent !== null || element === document.activeElement,
  )
}

export interface UseDialogFocusOptions {
  /** 弹窗 / 浮层是否打开；关闭时不接管焦点 */
  open: boolean
  /** 是否响应 Escape 关闭（不可关闭的弹窗传 false） */
  closeOnEscape?: boolean
  /** Escape 或焦点逃逸时回调关闭 */
  onClose?: () => void
  /** 是否把背景节点置为 inert（背景不可聚焦/交互/读屏）；背景结构为直接兄弟节点时使用 */
  inertBackground?: boolean
}

/**
 * 弹窗 / 浮层焦点管理：
 * - 打开时把焦点移入弹窗内首个可聚焦元素
 * - Tab / Shift+Tab 在弹窗首尾循环，焦点不逃逸到背景
 * - Escape 触发 onClose（可关闭时）
 * - 关闭 / 卸载后焦点回到触发元素
 */
export function useDialogFocus<T extends HTMLElement = HTMLDivElement>(
  options: UseDialogFocusOptions,
): { ref: RefObject<T | null> } {
  const { open, closeOnEscape = true, onClose, inertBackground = false } = options
  const ref = useRef<T | null>(null)
  const previouslyFocused = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    if (!previouslyFocused.current) {
      previouslyFocused.current = document.activeElement as HTMLElement | null
    }
    const root = ref.current
    if (root) {
      const focusables = getFocusable(root)
      focusables[0]?.focus({ preventScroll: true })
    }

    // 把背景内容置为 inert：背景元素不可聚焦、不可交互，读屏也不进入；
    // Toast 是独立的状态播报 live region，保留其可访问性不做 inert。
    const scene = inertBackground ? root?.closest('.scene') : null
    const inerted: HTMLElement[] = []
    if (scene) {
      Array.from(scene.children).forEach((child) => {
        if (root && child.contains(root)) return
        const el = child as HTMLElement
        if (el.classList?.contains('toast')) return
        el.inert = true
        inerted.push(el)
      })
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (closeOnEscape && onCloseRef.current) {
          event.preventDefault()
          event.stopPropagation()
          onCloseRef.current()
        }
        return
      }
      if (event.key !== 'Tab' || !root) return
      const focusables = getFocusable(root)
      if (focusables.length === 0) {
        event.preventDefault()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (event.shiftKey) {
        if (active === first || !root.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !root.contains(active)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
      inerted.forEach((el) => {
        el.inert = false
      })
      previouslyFocused.current?.focus({ preventScroll: true })
      previouslyFocused.current = null
    }
  }, [open, closeOnEscape, inertBackground])

  return { ref }
}
