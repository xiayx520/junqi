import { useEffect, useRef, type RefObject } from 'react'
import { isCompositionKey } from './keyboard'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => element.offsetParent !== null || element === document.activeElement,
  )
}

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'file',
  'range',
  'color',
  'image',
])

// 可编辑控件内的 Escape 交由控件自身处理（如重命名输入框取消编辑），弹窗不抢占
const isEditableEscapeTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'TEXTAREA') return !(target as HTMLTextAreaElement).readOnly
  if (tag !== 'INPUT') return false
  const input = target as HTMLInputElement
  return !input.readOnly && !NON_TEXT_INPUT_TYPES.has(input.type)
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
 * - inertBackground 为 true 时 Tab / Shift+Tab 在弹窗首尾循环，焦点不逃逸到背景；
 *   非阻塞弹窗（inertBackground=false）不拦截 Tab，允许焦点移到背景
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
    // 用 document.querySelector('.scene') 定位场景，兼容移动到 document.body 的 portal 浮层：
    // 浮层在场景内时 inert 其余兄弟节点，在场景外（portal）时逐子节点 inert 其余背景并同样跳过 .toast。
    const scene = inertBackground ? document.querySelector<HTMLElement>('.scene') : null
    const inerted: Array<{ element: HTMLElement; wasInert: boolean }> = []
    const inertElement = (element: HTMLElement) => {
      inerted.push({ element, wasInert: element.inert })
      element.inert = true
    }
    if (scene && root) {
      if (scene.contains(root)) {
        Array.from(scene.children).forEach((child) => {
          if (child.contains(root)) return
          const el = child as HTMLElement
          if (el.classList?.contains('toast')) return
          inertElement(el)
        })
      } else {
        Array.from(scene.children).forEach((child) => {
          const el = child as HTMLElement
          if (el.classList?.contains('toast')) return
          inertElement(el)
        })
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (event.defaultPrevented || isCompositionKey(event) || isEditableEscapeTarget(event.target)) return
        if (closeOnEscape && onCloseRef.current) {
          event.preventDefault()
          event.stopPropagation()
          onCloseRef.current()
        }
        return
      }
      if (event.key !== 'Tab' || !root || !inertBackground) return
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
      inerted.forEach(({ element, wasInert }) => {
        element.inert = wasInert
      })
      previouslyFocused.current?.focus({ preventScroll: true })
      previouslyFocused.current = null
    }
  }, [open, closeOnEscape, inertBackground])

  return { ref }
}
