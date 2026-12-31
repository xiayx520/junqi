import { memo } from 'react'
import type { PieceType } from '../game/types'

const STAR_PATH =
  'M12 2.2 14.8 8.2 21.3 9 16.5 13.6 17.8 20 12 16.8 6.2 20 7.5 13.6 2.7 9 9.2 8.2Z'

const RANK_STARS: Partial<Record<PieceType, { stars: [number, number][]; scale: number }>> = {
  divisionCommander: {
    stars: [
      [6.8, 6.4],
      [17.2, 6.4],
      [12, 17.1],
    ],
    scale: 0.5,
  },
  brigadeCommander: {
    stars: [
      [6.5, 12],
      [17.5, 12],
    ],
    scale: 0.64,
  },
  regimentCommander: {
    stars: [[12, 12]],
    scale: 0.95,
  },
}

const RANK_BARS: Partial<Record<PieceType, number>> = {
  battalionCommander: 3,
  companyCommander: 2,
  platoonCommander: 1,
}

const rankStarNodes = (spec: { stars: [number, number][]; scale: number }) =>
  spec.stars.map(([cx, cy], index) => (
    <path
      key={index}
      d={STAR_PATH}
      transform={`translate(${cx} ${cy}) scale(${spec.scale}) translate(-12 -12)`}
    />
  ))

const rankBarNodes = (count: number) => {
  const ys = count === 3 ? [6, 12, 18] : count === 2 ? [8.5, 15.5] : [12]
  return ys.map((y) => <rect key={y} x="4" y={y - 1.5} width="16" height="3" rx="1.5" />)
}

// 明棋兵种徽记：只做视觉分类，不替代棋子文字，不参与暗棋渲染
export const PieceGlyph = memo(function PieceGlyph({
  type,
  wordMode,
  rotation = 0,
}: {
  type: PieceType
  wordMode: 'two' | 'one'
  rotation?: number
}) {
  // 与棋子文字同视角：旋转后锚定到该视角的右上角（父级根据 rot-* 调整到对应物理角落）
  let content
  if (type === 'commander' || type === 'armyCommander') {
    content = (
      <>
        <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2.2" />
        {type === 'armyCommander' && (
          <path
            d="M4.4 17.6C3.2 13.6 3.9 10.4 6 7.9M19.6 17.6c1.2-4 .5-7.2-1.6-9.7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        )}
        <path d={STAR_PATH} transform="translate(12 12) scale(0.76) translate(-12 -12)" />
      </>
    )
  } else if (type === 'engineer') {
    content = (
      <path
        d="M15.4 5.2a4.8 4.8 0 0 0-6.2 6.2L3 17.6l3.4 3.4 6.2-6.2a4.8 4.8 0 0 0 6.2-6.2l-2.8 2.8-2.8-.8-.8-2.8 2.8-2.8Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
    )
  } else if (type === 'bomb') {
    content = (
      <>
        <circle cx="9.2" cy="15" r="4.8" fill="none" stroke="currentColor" strokeWidth="2.3" />
        <path
          d="M12.8 11.4c.5-2.3 2-3.9 4.2-4.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
        <path d="M17.8 3.4l1.1 2.6 2.6 1.1-2.6 1.1-1.1 2.6-1.1-2.6-2.6-1.1 2.6-1.1Z" fill="currentColor" />
      </>
    )
  } else if (type === 'mine') {
    content = (
      <>
        <path
          d="M12 2.6 22.2 20.4H1.8Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <path d="M12 8.6v5.2" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="12" cy="17" r="1.4" fill="currentColor" />
      </>
    )
  } else if (type === 'flag') {
    content = (
      <>
        <path
          d="M6 21V3M6 4.2h12.4l-2.4 3.6 2.4 3.6H6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </>
    )
  } else if (RANK_BARS[type]) {
    content = <>{rankBarNodes(RANK_BARS[type] ?? 1)}</>
  } else {
    content = <>{rankStarNodes(RANK_STARS[type] ?? { stars: [[12, 12]], scale: 0.95 })}</>
  }

  const rotationClass =
    rotation === 90 ? ' rot-90' : rotation === -90 ? ' rot-neg90' : rotation === 180 ? ' rot-180' : ''

  return (
    <span
      className={`piece-glyph glyph-${type}${rotationClass}${wordMode === 'one' ? ' word-one' : ''}`}
      style={rotation ? { transform: `rotate(${rotation}deg)` } : undefined}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
        {content}
      </svg>
    </span>
  )
})