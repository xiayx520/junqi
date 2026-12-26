import type { UnlockId } from '../content/unlocks'

// 轻量 SVG 收藏图标：徽章显示在角色卡与收藏页，边框只用 CSS 装饰。
export function UnlockGlyph({ id }: { id: UnlockId }) {
  switch (id) {
    case 'badge-rookie':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M12 3 14.6 8.4 20.5 9.2 16.2 13.4 17.3 19.3 12 16.5 6.7 19.3 7.8 13.4 3.5 9.2 9.4 8.4Z" fill="currentColor" />
        </svg>
      )
    case 'badge-capture':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            d="M5 4 19 20M19 4 5 20M7.5 5.5 5 8l3 3M16.5 5.5 19 8l-3 3"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="2.4" fill="currentColor" />
        </svg>
      )
    case 'badge-flag':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M6 21V4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M7 5.5 18.5 8 7 12.5Z" fill="currentColor" />
          <path d="M5 21h5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      )
    case 'badge-veteran':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            d="M12 2.8 19 5.4v6.2c0 4.6-2.9 7.8-7 9.6-4.1-1.8-7-5-7-9.6V5.4Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          />
          <path
            d="M12 7.1 13.4 10l3.2.5-2.3 2.2.6 3.1-2.9-1.5-2.9 1.5.6-3.1-2.3-2.2 3.2-.5Z"
            fill="currentColor"
          />
        </svg>
      )
    default:
      return null
  }
}