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
