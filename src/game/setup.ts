import { ALL_PIECES, PIECE_DEFS, PIECE_ORDER } from './pieces.ts'
import { homeNodeId, hqNodeIds, nodesById, nonCampNodeIds } from './board.ts'
import type { Layout, PieceType, Seat, SetupValidationError } from './types'

export type Rng = () => number

export const mulberry32 = (seed: number): Rng => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const shuffle = <T,>(items: T[], rng: Rng): T[] => {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

const pick = <T,>(items: T[], rng: Rng): T => items[Math.floor(rng() * items.length)]

export const createRandomLayout = (seat: Seat, rng: Rng = Math.random): Layout => {
  const layout: Layout = {}
  const available = shuffle(nonCampNodeIds[seat], rng)
  const hqOfSeat = hqNodeIds.filter((id) => nodesById[id].seat === seat)
  const flagNode = pick(hqOfSeat, rng)
  layout[flagNode] = 'flag'

  const mineCandidates = available.filter(
    (id) => id !== flagNode && nodesById[id].r <= 1,
  )
  const mineNodes = shuffle(mineCandidates, rng).slice(0, PIECE_DEFS.mine.count)
  for (const id of mineNodes) layout[id] = 'mine'

  const bombCandidates = available.filter(
    (id) => !layout[id] && nodesById[id].r <= 4,
  )
  const bombNodes = shuffle(bombCandidates, rng).slice(0, PIECE_DEFS.bomb.count)
  for (const id of bombNodes) layout[id] = 'bomb'

  const remainingPieces: PieceType[] = ALL_PIECES.filter(
    (type) => type !== 'flag' && type !== 'mine' && type !== 'bomb',
  )
  const remainingNodes = available.filter((id) => !layout[id])
  const shuffledPieces = shuffle(remainingPieces, rng)
  remainingNodes.forEach((id, index) => {
    layout[id] = shuffledPieces[index]
  })

  return layout
}

export const createRandomLayouts = (rng: Rng = Math.random): Record<Seat, Layout> => ({
  0: createRandomLayout(0, rng),
  1: createRandomLayout(1, rng),
  2: createRandomLayout(2, rng),
  3: createRandomLayout(3, rng),
})

export const validateLayout = (seat: Seat, layout: Layout): SetupValidationError[] => {
  const errors: SetupValidationError[] = []
  const seatNodes = nonCampNodeIds[seat]
  const seatNodeSet = new Set(seatNodes)

  const missing = seatNodes.filter((id) => !layout[id])
  const extras = Object.keys(layout).filter((id) => !seatNodeSet.has(id))
  if (missing.length || extras.length) {
    errors.push({
      code: 'coverage',
      message: '布阵必须填满除行营外的全部兵站',
      nodeIds: [...missing, ...extras],
    })
  }

  const counts: Record<string, number> = {}
  for (const type of Object.values(layout)) {
    counts[type] = (counts[type] ?? 0) + 1
  }
  const wrongCounts = PIECE_ORDER.map((type) => PIECE_DEFS[type]).filter(
    (def) => (counts[def.type] ?? 0) !== def.count,
  )
  if (wrongCounts.length) {
    errors.push({
      code: 'count',
      message: `棋子数量不符合：${wrongCounts.map((def) => def.name).join('、')}`,
      nodeIds: [],
    })
  }

  const flagNodes = Object.entries(layout)
    .filter(([, type]) => type === 'flag')
    .map(([id]) => id)
  if (flagNodes.length !== 1) {
    errors.push({ code: 'flag-count', message: '必须且只能有一枚军旗', nodeIds: flagNodes })
  }
  for (const id of flagNodes) {
    const node = nodesById[id]
    if (node && node.kind !== 'hq') {
      errors.push({ code: 'flag-hq', message: '军旗必须放在大本营', nodeIds: [id] })
    }
  }

  const mineNodes = Object.entries(layout)
    .filter(([, type]) => type === 'mine')
    .map(([id]) => id)
  const badMines = mineNodes.filter((id) => (nodesById[id]?.r ?? 0) > 1)
  if (badMines.length) {
    errors.push({ code: 'mine-row', message: '地雷只能放在最后两排', nodeIds: badMines })
  }

  const bombNodes = Object.entries(layout)
    .filter(([, type]) => type === 'bomb')
    .map(([id]) => id)
  const badBombs = bombNodes.filter((id) => (nodesById[id]?.r ?? 0) > 4)
  if (badBombs.length) {
    errors.push({ code: 'bomb-row', message: '炸弹不能放在第一排', nodeIds: badBombs })
  }

  return errors
}

export type LayoutRiskCode = 'flag-weak' | 'commander-front' | 'bombs-away'

export interface LayoutRisk {
  code: LayoutRiskCode
  message: string
  nodeIds: string[]
}

const FLAG_GUARD_TYPES = new Set<PieceType>([
  'mine',
  'bomb',
  'commander',
  'armyCommander',
  'divisionCommander',
])

const FRONT_FORCE_TYPES = new Set<PieceType>(['commander', 'armyCommander'])

const BOMB_ANCHOR_TYPES = new Set<PieceType>([
  'commander',
  'armyCommander',
  'divisionCommander',
])

const BOMB_FAR_DISTANCE = 3

const nodeTypes = (layout: Layout, type: PieceType): string[] =>
  Object.entries(layout)
    .filter(([, value]) => value === type)
    .map(([id]) => id)

// 阵型风险仅用于提示，不参与硬性校验，也不阻止完成调度
export const evaluateLayoutRisks = (seat: Seat, layout: Layout): LayoutRisk[] => {
  const risks: LayoutRisk[] = []

  const flagNode = nodeTypes(layout, 'flag')[0]
  const flag = flagNode ? nodesById[flagNode] : null
  if (flag && flag.seat === seat) {
    // 大本营相邻的道路格：同排左右与正前方一格
    const adjacent = (
      [
        [flag.r, flag.c - 1],
        [flag.r, flag.c + 1],
        [flag.r + 1, flag.c],
      ] as Array<[number, number]>
    )
      .filter(([r, c]) => r >= 0 && r <= 5 && c >= 0 && c <= 4)
      .map(([r, c]) => homeNodeId(seat, r, c))
      .filter((id) => nodesById[id] && nodesById[id].kind !== 'camp')
    const guards = adjacent.filter((id) => {
      const type = layout[id]
      return type !== undefined && FLAG_GUARD_TYPES.has(type)
    })
    if (guards.length === 0) {
      risks.push({
        code: 'flag-weak',
        message: '军旗附近缺少地雷、炸弹或大子',
        nodeIds: [flagNode, ...adjacent],
      })
    }
  }

  const frontForces = Object.entries(layout)
    .filter(([id, type]) => {
      const node = nodesById[id]
      return node?.seat === seat && node.r === 5 && FRONT_FORCE_TYPES.has(type)
    })
    .map(([id]) => id)
  if (frontForces.length > 0) {
    risks.push({
      code: 'commander-front',
      message: '司令或军长位于最前排，开局容易被针对',
      nodeIds: frontForces,
    })
  }

  const bombs = nodeTypes(layout, 'bomb')
  const anchors = Object.entries(layout)
    .filter(([id, type]) => nodesById[id]?.seat === seat && BOMB_ANCHOR_TYPES.has(type))
    .map(([id]) => nodesById[id])
  if (bombs.length === 2 && anchors.length > 0) {
    const farBombs = bombs.filter((id) => {
      const node = nodesById[id]
      return node
        ? anchors.every(
            (anchor) => Math.abs(anchor.r - node.r) + Math.abs(anchor.c - node.c) > BOMB_FAR_DISTANCE,
          )
        : false
    })
    if (farBombs.length === bombs.length) {
      risks.push({
        code: 'bombs-away',
        message: '两枚炸弹都远离司令 / 军长',
        nodeIds: [...bombs, ...anchors.map((node) => node.id)],
      })
    }
  }

  return risks
}

export const layoutErrorsForNodes = (errors: SetupValidationError[]): Set<string> => {
  const set = new Set<string>()
  for (const error of errors) {
    for (const id of error.nodeIds) set.add(id)
  }
  return set
}

export const swapLayoutPieces = (layout: Layout, a: string, b: string): Layout => {
  if (a === b) return layout
  const next = { ...layout }
  const typeA = next[a]
  const typeB = next[b]
  if (!typeA || !typeB) return layout
  next[a] = typeB
  next[b] = typeA
  return next
}

export type RelativeLayout = Record<string, PieceType>

export const toRelativeLayout = (seat: Seat, layout: Layout): RelativeLayout => {
  const result: RelativeLayout = {}
  for (const [nodeId, type] of Object.entries(layout)) {
    const node = nodesById[nodeId]
    if (!node || node.seat !== seat) continue
    result[`${node.r}-${node.c}`] = type
  }
  return result
}

const RELATIVE_NODE_KEY = /^[0-5]-[0-4]$/

export const fromRelativeLayout = (seat: Seat, relative: RelativeLayout): Layout => {
  const result: Layout = {}
  for (const [key, type] of Object.entries(relative)) {
    if (!RELATIVE_NODE_KEY.test(key)) continue
    const [r, c] = key.split('-').map(Number)
    result[homeNodeId(seat, r, c)] = type
  }
  return result
}
