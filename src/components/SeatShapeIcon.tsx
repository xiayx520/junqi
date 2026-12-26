import type { SeatShape } from '../game/relations'

export function SeatShapeIcon({
  shape,
  className,
}: {
  shape: SeatShape
  className?: string
}) {
  return (
    <svg
      className={className ? `seat-shape-icon ${className}` : 'seat-shape-icon'}
      viewBox="0 0 12 12"
      aria-hidden="true"
      focusable="false"
    >
      {shape === 'circle' && <circle cx="6" cy="6" r="4.1" />}
      {shape === 'triangle' && <path d="M6 1.3 10.8 10.2H1.2Z" />}
      {shape === 'square' && <rect x="2" y="2" width="8" height="8" rx="0.8" />}
      {shape === 'diamond' && <path d="M6 1 11 6 6 11 1 6Z" />}
    </svg>
  )
}