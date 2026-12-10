import { homeNodeId, hqNodeIds, nodesById, nonCampNodeIds, railNodeIds } from './board'
import { PIECE_DEFS } from './pieces'
import { createRandomLayout, type Rng } from './setup'
import type { Layout, PieceType, Seat } from './types'

const pickWeighted = <T,>(items: T[], weight: (item: T) => number, rng: Rng): T => {
  const weights = items.map((item) => Math.max(0.05, weight(item)))
  const total = weights.reduce((sum, value) => sum + value, 0)
  let roll = rng() * total
  for (let index = 0; index < items.length; index += 1) {
    roll -= weights[index]
    if (roll <= 0) return items[index]
  }
  return items[items.length - 1]
}

const pieceOrder: PieceType[] = [
  'commander',
  'armyCommander',
  'engineer',
  'divisionCommander',
  'brigadeCommander',
  'regimentCommander',
  'battalionCommander',
  'companyCommander',
  'platoonCommander',
]

const remainingPieces = (): PieceType[] => {
  const result: PieceType[] = []
  for (const type of pieceOrder) {
    for (let index = 0; index < PIECE_DEFS[type].count; index += 1) result.push(type)
  }
  return result
}

const removePiece = (pieces: PieceType[], type: PieceType) => {
  const index = pieces.indexOf(type)
  if (index >= 0) pieces.splice(index, 1)
}

/**
 * 固定阵型的落点权重：
 * - 大棋留在中后场，避免第一排；
 * - 工兵和高机动棋子靠铁路；
 * - 连排等小棋承担前场。
 */
const pieceNodeWeight = (type: PieceType, nodeId: string): number => {
  const node = nodesById[nodeId]
  const onRail = railNodeIds.has(nodeId)
  const back = node.r <= 1
  const front = node.r === 5
  switch (type) {
    case 'commander':
    case 'armyCommander':
      return (
        0.4 +
        (onRail ? 2 : 0) +
        (node.r >= 2 && node.r <= 3 ? 3 : 0) +
        (front ? -8 : 0) +
        (back ? -2 : 0)
      )
    case 'divisionCommander':
      return (
        0.6 +
        (onRail ? 2 : 0) +
        (node.r >= 2 && node.r <= 4 ? 3 : 0) +
        (front ? -6 : 0)
      )
    case 'brigadeCommander':
      return 1 + (onRail ? 1 : 0) + (node.r >= 2 && node.r <= 4 ? 2 : 0) + (front ? -3 : 0)
    case 'regimentCommander':
    case 'battalionCommander':
      return 1 + (node.r >= 3 ? 2 : 0) + (front ? 2 : 0) + (back ? -1 : 0)
    case 'companyCommander':
    case 'platoonCommander':
      return 1 + (front ? 4 : 0) + (node.r >= 2 && node.r <= 4 ? 1 : 0) - (back ? 1 : 0)
    case 'engineer':
      return 1 + (onRail ? 7 : 0) + (node.r >= 1 && node.r <= 3 ? 2 : 0) + (front ? 1 : 0)
    case 'bomb':
      // 兜底落点：炸弹不进第一排
      return 0.5 + (onRail ? 3 : 0) + (node.r >= 2 && node.r <= 3 ? 2 : 0) - (front ? 20 : 0)
    default:
      return 1
  }
}

/**
 * 规则化 AI 阵型，采用几套固定的关键阵型骨架：
 * - 军旗放在一个大本营，另一个大本营固定放排长守位；
 * - 三颗地雷集中在倒数第二排：两侧角落 + 军旗正前方；
 * - 双翼「师长 / 军长 + 炸弹」：炸弹固定在师长后一排，形成固定杀招；
 * - 司令居中，另一名军长 / 师长落在中路，工兵占铁路要道；
 * - 剩余棋子按位置权重填充，前场留给连排等小棋。
 */
export const createAiLayout = (seat: Seat, rng: Rng = Math.random): Layout => {
  const layout: Layout = {}
  const seatNodes = nonCampNodeIds[seat]
  const hqs = hqNodeIds.filter((nodeId) => nodesById[nodeId].seat === seat)
  const flagNode = pickWeighted(hqs, () => 1, rng)
  layout[flagNode] = 'flag'
  const flag = nodesById[flagNode]

  // 另一个大本营固定用排长占位，避免地雷分散
  const otherHq = hqs.find((nodeId) => nodeId !== flagNode)
  const pool = remainingPieces()
  if (otherHq) {
    layout[otherHq] = 'platoonCommander'
    removePiece(pool, 'platoonCommander')
  }

  // 三颗地雷集中在倒数第二排：两个角落 + 军旗正前方
  const nearFlagColumn = flag.c === 1 ? 1 : 3
  for (const [r, c] of [
    [1, 0],
    [1, nearFlagColumn],
    [1, 4],
  ] as Array<[number, number]>) {
    const nodeId = homeNodeId(seat, r, c)
    if (!layout[nodeId]) layout[nodeId] = 'mine'
  }

  const put = (type: PieceType, nodeId: string): boolean => {
    const node = nodesById[nodeId]
    if (!node || node.seat !== seat || node.kind !== 'normal' || layout[nodeId]) return false
    layout[nodeId] = type
    return true
  }

  // 双翼炸弹骨架：炸弹在师长 / 军长后一排
  layout[homeNodeId(seat, 2, 0)] = 'bomb'
  layout[homeNodeId(seat, 2, 4)] = 'bomb'

  // 35% 概率把一翼的师长换成军长，形成两种固定骨架
  const mixedWing = rng() < 0.35
  const flip = rng() < 0.5
  const leftType: PieceType = mixedWing
    ? flip
      ? 'armyCommander'
      : 'divisionCommander'
    : 'divisionCommander'
  const rightType: PieceType = mixedWing
    ? flip
      ? 'divisionCommander'
      : 'armyCommander'
    : 'divisionCommander'

  if (put(leftType, homeNodeId(seat, 3, 0))) removePiece(pool, leftType)
  if (put(rightType, homeNodeId(seat, 3, 4))) removePiece(pool, rightType)

  // 司令固定坐镇中路；军长 / 剩余师长落在中路两侧
  if (put('commander', homeNodeId(seat, 2, 2))) removePiece(pool, 'commander')
  const midType: PieceType = mixedWing ? 'divisionCommander' : 'armyCommander'
  const midColumn = rng() < 0.5 ? 1 : 3
  if (put(midType, homeNodeId(seat, 3, midColumn))) removePiece(pool, midType)

  // 工兵优先占铁路要道
  for (const [r, c] of [
    [1, 2],
    [4, 0],
    [4, 4],
  ] as Array<[number, number]>) {
    if (put('engineer', homeNodeId(seat, r, c))) removePiece(pool, 'engineer')
  }

  // 剩余棋子按固定位置权重填充
  for (const type of pool) {
    const candidates = seatNodes.filter(
      (nodeId) => !layout[nodeId] && nodesById[nodeId].kind === 'normal',
    )
    if (candidates.length === 0) break
    const nodeId = pickWeighted(candidates, (id) => pieceNodeWeight(type, id), rng)
    layout[nodeId] = type
  }

  return layout
}

// 保留玩家座位阵型，只替换三家电脑座位
export const replaceAiSeats = (
  layouts: Record<Seat, Layout>,
  rng: Rng = Math.random,
): Record<Seat, Layout> => ({
  ...layouts,
  1: createAiLayout(1, rng),
  2: createAiLayout(2, rng),
  3: createAiLayout(3, rng),
})

// 单机模式：玩家座位保持随机，电脑三家使用规则化阵型
export const createAiGameLayouts = (rng: Rng = Math.random): Record<Seat, Layout> => ({
  0: createRandomLayout(0, rng),
  1: createAiLayout(1, rng),
  2: createAiLayout(2, rng),
  3: createAiLayout(3, rng),
})
