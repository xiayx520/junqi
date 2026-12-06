import { hqNodeIds, nodesById, nonCampNodeIds, railNodeIds, roadAdjacency } from './board.ts'
import { PIECE_DEFS } from './pieces.ts'
import { createRandomLayout, shuffle, type Rng } from './setup.ts'
import type { Layout, PieceType, Seat } from './types.ts'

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

const pieceNodeWeight = (type: PieceType, nodeId: string): number => {
  const node = nodesById[nodeId]
  const onRail = railNodeIds.has(nodeId)
  const back = node.r <= 1
  const front = node.r === 5
  switch (type) {
    case 'commander':
    case 'armyCommander':
      return 1 + (onRail ? 5 : 0) + (node.r >= 2 && node.r <= 3 ? 3 : 0) + (front ? -1 : 0) + (back ? -3 : 0)
    case 'engineer':
      return 1 + (onRail ? 7 : 0) + (node.r >= 1 && node.r <= 3 ? 2 : 0) + (front ? 1 : 0)
    case 'divisionCommander':
    case 'brigadeCommander':
      return 1 + (onRail ? 2 : 0) + (node.r >= 2 && node.r <= 4 ? 2 : 0) + (front ? 1 : 0)
    case 'regimentCommander':
    case 'battalionCommander':
      return 1 + (onRail ? 1 : 0) + (node.r >= 3 ? 2 : 0) + (back ? -1 : 0)
    case 'companyCommander':
    case 'platoonCommander':
      return 1 + (front ? 3 : 0) + (node.r >= 2 && node.r <= 4 ? 1 : 0) + (onRail ? 0.5 : 0) - (back ? 1 : 0)
    default:
      return 1
  }
}

/**
 * 规则化 AI 阵型：
 * 军旗固定大本营，另一个大本营只放地雷或排长；
 * 军旗附近优先用地雷封口，炸弹放在中后场或铁路附近；
 * 工兵靠铁路，司令 / 军长放中后场，低阶棋子承担前场。
 */
export const createAiLayout = (seat: Seat, rng: Rng = Math.random): Layout => {
  const layout: Layout = {}
  const seatNodes = nonCampNodeIds[seat]
  const hqs = hqNodeIds.filter((nodeId) => nodesById[nodeId].seat === seat)
  const flagNode = pickWeighted(hqs, () => 1, rng)
  layout[flagNode] = 'flag'

  // 另一个大本营只允许放地雷或排长
  const otherHq = hqs.find((nodeId) => nodeId !== flagNode)
  const otherHqIsMine = Boolean(otherHq) && rng() < 0.5
  let mineCount = 0
  if (otherHq) {
    layout[otherHq] = otherHqIsMine ? 'mine' : 'platoonCommander'
    if (otherHqIsMine) mineCount += 1
  }

  // 优先把地雷放在军旗相邻路口，再用剩余地雷封住后两排
  const flagNeighbors = roadAdjacency[flagNode] ?? []
  const mineCandidates = seatNodes.filter(
    (nodeId) => !layout[nodeId] && nodesById[nodeId].r <= 1,
  )
  const nearFlag = shuffle(
    mineCandidates.filter((nodeId) => flagNeighbors.includes(nodeId)),
    rng,
  )
  for (const nodeId of nearFlag) {
    if (mineCount >= 2) break
    layout[nodeId] = 'mine'
    mineCount += 1
  }
  const restMines = shuffle(
    mineCandidates.filter((nodeId) => !layout[nodeId]),
    rng,
  )
  for (const nodeId of restMines) {
    if (mineCount >= PIECE_DEFS.mine.count) break
    layout[nodeId] = 'mine'
    mineCount += 1
  }

  // 炸弹优先铁路和中后场，避免第一排，也不进入大本营
  for (let index = 0; index < PIECE_DEFS.bomb.count; index += 1) {
    const candidates = seatNodes.filter(
      (nodeId) => !layout[nodeId] && nodesById[nodeId].r <= 4 && nodesById[nodeId].kind !== 'hq',
    )
    if (candidates.length === 0) break
    const nodeId = pickWeighted(
      candidates,
      (id) => {
        const node = nodesById[id]
        let weight = 1
        if (railNodeIds.has(id)) weight += 4
        if (node.r >= 2 && node.r <= 3) weight += 2
        return weight
      },
      rng,
    )
    layout[nodeId] = 'bomb'
  }

  const pieces = remainingPieces()
  if (otherHq && !otherHqIsMine) {
    const platoonIndex = pieces.indexOf('platoonCommander')
    if (platoonIndex >= 0) pieces.splice(platoonIndex, 1)
  }
  for (const type of pieces) {
    const candidates = seatNodes.filter(
      (nodeId) => !layout[nodeId] && nodesById[nodeId].kind !== 'hq',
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
