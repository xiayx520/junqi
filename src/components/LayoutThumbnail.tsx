import { memo } from 'react'
import { PIECE_DEFS } from '../game/pieces'
import type { RelativeLayout } from '../game/setup'
import type { PieceType } from '../game/types'

const CAMPS = new Set(['2-1', '2-3', '3-2', '4-1', '4-3'])
const ROWS = [5, 4, 3, 2, 1, 0]
const COLS = [0, 1, 2, 3, 4]

// 布阵缩略图：5×6 网格展示兵站与行营空位，用棋子简字区分军旗 / 地雷 / 炸弹与兵种
export const LayoutThumbnail = memo(function LayoutThumbnail({
  cells,
  label = '阵型缩略图',
}: {
  cells: RelativeLayout
  label?: string
}) {
  return (
    <div className="layout-thumb" role="img" aria-label={label}>
      {ROWS.map((r) =>
        COLS.map((c) => {
          const key = `${r}-${c}`
          if (CAMPS.has(key)) {
            return <span key={key} className="layout-thumb-cell camp" aria-hidden="true" />
          }
          const type = cells[key] as PieceType | undefined
          const def = type ? PIECE_DEFS[type] : null
          return (
            <span
              key={key}
              className={`layout-thumb-cell${def ? ` filled type-${type}` : ''}`}
              title={def?.name ?? '空兵站'}
            >
              {def?.oneChar ?? ''}
            </span>
          )
        }),
      )}
    </div>
  )
})