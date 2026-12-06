import { ALL_PIECES, PIECE_DEFS } from './pieces.ts'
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
  const wrongCounts = Object.values(PIECE_DEFS).filter(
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
    if (nodesById[id].kind !== 'hq') {
      errors.push({ code: 'flag-hq', message: '军旗必须放在大本营', nodeIds: [id] })
    }
  }

  const mineNodes = Object.entries(layout)
    .filter(([, type]) => type === 'mine')
    .map(([id]) => id)
  const badMines = mineNodes.filter((id) => nodesById[id].r > 1)
  if (badMines.length) {
    errors.push({ code: 'mine-row', message: '地雷只能放在最后两排', nodeIds: badMines })
  }

  const bombNodes = Object.entries(layout)
    .filter(([, type]) => type === 'bomb')
    .map(([id]) => id)
  const badBombs = bombNodes.filter((id) => nodesById[id].r > 4)
  if (badBombs.length) {
    errors.push({ code: 'bomb-row', message: '炸弹不能放在第一排', nodeIds: badBombs })
  }

  return errors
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

export const fromRelativeLayout = (seat: Seat, relative: RelativeLayout): Layout => {
  const result: Layout = {}
  for (const [key, type] of Object.entries(relative)) {
    const [r, c] = key.split('-').map(Number)
    if (!Number.isFinite(r) || !Number.isFinite(c)) continue
    if (r < 0 || r > 5 || c < 0 || c > 4) continue
    result[homeNodeId(seat, r, c)] = type
  }
  return result
}
