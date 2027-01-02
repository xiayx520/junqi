// 棋盘落点与棋子的无障碍名称生成（纯函数，便于单测）

export const SEAT_NAMES = ['下方', '右方', '上方', '左方'] as const

export type BoardNodeKind = 'normal' | 'camp' | 'hq' | 'center'

export interface NodeA11yInfo {
  seat: number | null
  row: number
  col: number
  kind: BoardNodeKind
}

const KIND_LABEL: Record<BoardNodeKind, string> = {
  normal: '兵站',
  camp: '行营',
  hq: '大本营',
  center: '九宫',
}

/**
 * 生成棋盘落点的无障碍名称。
 * @param info 落点归属 / 行列 / 类型
 * @param pieceLabel 落点上的棋子描述（如「排长」「未知棋子」）；为空表示空位
 */
export function describeNode(info: NodeA11yInfo, pieceLabel?: string | null): string {
  const kind = KIND_LABEL[info.kind]
  if (info.seat === null) {
    return pieceLabel ? `中央九宫 ${pieceLabel}` : `中央九宫 空位`
  }
  const seatName = SEAT_NAMES[info.seat] ?? `席位${info.seat}`
  const position = `第${info.row + 1}行 第${info.col + 1}列`
  const piece = pieceLabel ? ` ${pieceLabel}` : ' 空位'
  return `${seatName} ${position} ${kind}${piece}`
}

export type BoardArrowDirection = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

export interface BoardPoint {
  x: number
  y: number
}

// 落点网格间距为 1 格（约 47px），斜向道路相邻为 √2 格（约 67px）；
// 主方向距离超过该上限说明候选落点已经跨过中间区域，属于跨席位大跳，应放弃。
export const BOARD_ARROW_MAX_PRIMARY_DISTANCE = 72
// 横向偏移超过主方向距离的 1.5 倍时，位移主要发生在另一条轴上，
// 与按键方向不一致（如按左却几乎垂直上移），同样视为无效候选。
export const BOARD_ARROW_MAX_CROSS_RATIO = 1.5

/**
 * 在棋盘落点坐标中按屏幕方向查找最近的相邻落点（用于方向键移动 roving 焦点）。
 * 只在主方向距离一格以内、且位移以按键方向为主的候选中选择，横向偏移最小者优先；
 * 该方向没有合理相邻落点时返回 null（焦点保持原地），避免从棋盘边缘跳到其他席位。
 */
export function findDirectionalNeighbor(
  currentId: string,
  direction: BoardArrowDirection,
  coords: Record<string, BoardPoint>,
): string | null {
  const current = coords[currentId]
  if (!current) return null
  const horizontal = direction === 'ArrowLeft' || direction === 'ArrowRight'
  let bestId: string | null = null
  let bestCross = Number.POSITIVE_INFINITY
  let bestPrimary = Number.POSITIVE_INFINITY
  for (const [id, point] of Object.entries(coords)) {
    if (id === currentId) continue
    const dx = point.x - current.x
    const dy = point.y - current.y
    const primary =
      direction === 'ArrowRight'
        ? dx
        : direction === 'ArrowLeft'
          ? -dx
          : direction === 'ArrowDown'
            ? dy
            : -dy
    if (primary <= 0.5) continue
    if (primary > BOARD_ARROW_MAX_PRIMARY_DISTANCE) continue
    const cross = Math.abs(horizontal ? dy : dx)
    if (cross > primary * BOARD_ARROW_MAX_CROSS_RATIO) continue
    if (cross < bestCross || (cross === bestCross && primary < bestPrimary)) {
      bestCross = cross
      bestPrimary = primary
      bestId = id
    }
  }
  return bestId
}
