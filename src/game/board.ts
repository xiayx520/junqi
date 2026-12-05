import type { BoardNode, Board, Layout, PieceType, RailEdge, RailIncidence, Seat, Vec } from './types'

export const BOARD_MARGIN = 1
export const BOARD_HALF = 8
export const VIEW_SIZE = (BOARD_HALF + BOARD_MARGIN) * 2

const CAMPS = new Set(['2-1', '2-3', '3-2', '4-1', '4-3'])
const HQS = new Set(['0-1', '0-3'])

export const homeNodeId = (seat: Seat, r: number, c: number) => `h${seat}-${r}-${c}`
export const centerNodeId = (i: number, j: number) => `k${i}-${j}`

const localToWorld = (seat: Seat, r: number, c: number): Vec => {
  switch (seat) {
    case 0:
      return { x: c - 2, y: 8 - r }
    case 1:
      return { x: 8 - r, y: 2 - c }
    case 2:
      return { x: 2 - c, y: r - 8 }
    case 3:
      return { x: r - 8, y: c - 2 }
  }
}

export const homeCenter = (seat: Seat): Vec => {
  switch (seat) {
    case 0:
      return { x: 0, y: 5.5 }
    case 1:
      return { x: 5.5, y: 0 }
    case 2:
      return { x: 0, y: -5.5 }
    case 3:
      return { x: -5.5, y: 0 }
  }
}

export const nodesById: Record<string, BoardNode> = {}
export const nodes: BoardNode[] = []
export const seatNodeIds: Record<Seat, string[]> = { 0: [], 1: [], 2: [], 3: [] }
export const campNodeIds: string[] = []
export const hqNodeIds: string[] = []
export const nonCampNodeIds: Record<Seat, string[]> = { 0: [], 1: [], 2: [], 3: [] }
export const centerNodeIds: string[] = []
export const railNodeIds = new Set<string>()

for (const seat of [0, 1, 2, 3] as const) {
  for (let r = 0; r < 6; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      const id = homeNodeId(seat, r, c)
      const key = `${r}-${c}`
      const kind = CAMPS.has(key) ? 'camp' : HQS.has(key) ? 'hq' : 'normal'
      const pos = localToWorld(seat, r, c)
      const node: BoardNode = { id, seat, r, c, kind, x: pos.x, y: pos.y }
      nodes.push(node)
      nodesById[id] = node
      seatNodeIds[seat].push(id)
      if (kind === 'camp') campNodeIds.push(id)
      if (kind === 'hq') hqNodeIds.push(id)
      if (kind !== 'camp') nonCampNodeIds[seat].push(id)
      // 前沿与倒数第二排是铁路；边线铁路从倒数第二排开始
      if (r === 5 || r === 1 || (r >= 1 && (c === 0 || c === 4))) railNodeIds.add(id)
    }
  }
}

for (let i = 0; i < 3; i += 1) {
  for (let j = 0; j < 3; j += 1) {
    const id = centerNodeId(i, j)
    const node: BoardNode = {
      id,
      seat: null,
      r: i,
      c: j,
      kind: 'center',
      x: -2 + j * 2,
      y: -2 + i * 2,
    }
    nodes.push(node)
    nodesById[id] = node
    centerNodeIds.push(id)
    railNodeIds.add(id)
  }
}

const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)

export const roadEdges: Array<[string, string]> = []
const roadSeen = new Set<string>()
const addRoad = (a: string, b: string) => {
  const key = edgeKey(a, b)
  if (roadSeen.has(key)) return
  roadSeen.add(key)
  roadEdges.push([a, b])
}

for (const seat of [0, 1, 2, 3] as const) {
  for (let r = 0; r < 6; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      if (r < 5) addRoad(homeNodeId(seat, r, c), homeNodeId(seat, r + 1, c))
      // 最后一排（大本营所在行）全部按公路处理
      if (c < 4) addRoad(homeNodeId(seat, r, c), homeNodeId(seat, r, c + 1))
    }
  }
  for (let r = 0; r < 6; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      if (!CAMPS.has(`${r}-${c}`)) continue
      for (const dr of [-1, 1]) {
        for (const dc of [-1, 1]) {
          const nr = r + dr
          const nc = c + dc
          if (nr < 0 || nr > 5 || nc < 0 || nc > 4) continue
          addRoad(homeNodeId(seat, r, c), homeNodeId(seat, nr, nc))
        }
      }
    }
  }
}

export const roadAdjacency: Record<string, string[]> = {}
for (const id of Object.keys(nodesById)) roadAdjacency[id] = []
for (const [a, b] of roadEdges) {
  roadAdjacency[a].push(b)
  roadAdjacency[b].push(a)
}

export const railEdges: RailEdge[] = []
const railSeen = new Set<string>()
let railEdgeIndex = 0
const addRail = (a: string, b: string, arc = false) => {
  const key = edgeKey(a, b)
  if (railSeen.has(key)) return
  railSeen.add(key)
  const id = `r${railEdgeIndex}`
  railEdgeIndex += 1
  railEdges.push({ id, a, b, arc })
}

for (const seat of [0, 1, 2, 3] as const) {
  // 倒数第二排是一条横向 / 纵向铁路；最后一排是公路
  for (let c = 0; c < 4; c += 1) addRail(homeNodeId(seat, 1, c), homeNodeId(seat, 1, c + 1))
  for (let c = 0; c < 4; c += 1) addRail(homeNodeId(seat, 5, c), homeNodeId(seat, 5, c + 1))
  for (const c of [0, 4]) {
    // 边线铁路从倒数第二排开始，最后一格用公路连接
    for (let r = 1; r < 5; r += 1) addRail(homeNodeId(seat, r, c), homeNodeId(seat, r + 1, c))
  }
  for (const c of [0, 2, 4]) {
    let center: string
    if (seat === 0) center = centerNodeId(2, c / 2)
    else if (seat === 1) center = centerNodeId((4 - c) / 2, 2)
    else if (seat === 2) center = centerNodeId(0, (4 - c) / 2)
    else center = centerNodeId(c / 2, 0)
    addRail(homeNodeId(seat, 5, c), center)
  }
}

for (let i = 0; i < 3; i += 1) {
  for (let j = 0; j < 2; j += 1) addRail(centerNodeId(i, j), centerNodeId(i, j + 1))
}
for (let j = 0; j < 3; j += 1) {
  for (let i = 0; i < 2; i += 1) addRail(centerNodeId(i, j), centerNodeId(i + 1, j))
}

addRail(homeNodeId(2, 5, 0), homeNodeId(1, 5, 4), true)
addRail(homeNodeId(2, 5, 4), homeNodeId(3, 5, 0), true)
addRail(homeNodeId(0, 5, 4), homeNodeId(1, 5, 0), true)
addRail(homeNodeId(0, 5, 0), homeNodeId(3, 5, 4), true)

const norm = (v: Vec): Vec => {
  const len = Math.hypot(v.x, v.y) || 1
  return { x: v.x / len, y: v.y / len }
}

export const railIncidence: Record<string, RailIncidence[]> = {}
for (const id of Object.keys(nodesById)) railIncidence[id] = []
for (const edge of railEdges) {
  const a = nodesById[edge.a]
  const b = nodesById[edge.b]
  const dirAB = norm({ x: b.x - a.x, y: b.y - a.y })
  const dirBA = { x: -dirAB.x, y: -dirAB.y }
  railIncidence[a.id].push({ edgeId: edge.id, to: b.id, dir: dirAB, arc: edge.arc })
  railIncidence[b.id].push({ edgeId: edge.id, to: a.id, dir: dirBA, arc: edge.arc })
}

export const railEdgeById: Record<string, RailEdge> = {}
for (const edge of railEdges) railEdgeById[edge.id] = edge

const curvePairKey = (nodeId: string, edgeA: string, edgeB: string) =>
  `${nodeId}|${edgeA < edgeB ? `${edgeA}|${edgeB}` : `${edgeB}|${edgeA}`}`

// 弧形铁路只连接相邻两家的边线；前沿同排线和九宫连接线都是直角路口。
export const railCurvePairs = new Set<string>()
for (const arcEdge of railEdges.filter((edge) => edge.arc)) {
  for (const endpoint of [arcEdge.a, arcEdge.b]) {
    const node = nodesById[endpoint]
    for (const inc of railIncidence[endpoint]) {
      if (inc.edgeId === arcEdge.id) continue
      const other = nodesById[inc.to]
      const isSideRail =
        other.seat === node.seat && other.c === node.c && other.r === node.r - 1
      if (!isSideRail) continue
      railCurvePairs.add(curvePairKey(endpoint, arcEdge.id, inc.edgeId))
    }
  }
}

export interface RailTransition {
  allowed: boolean
  straight: boolean
}

export const railTransition = (nodeId: string, edgeA: string, edgeB: string): RailTransition => {
  const inc = railIncidence[nodeId]
  const a = inc.find((item) => item.edgeId === edgeA)
  const b = inc.find((item) => item.edgeId === edgeB)
  if (!a || !b) return { allowed: false, straight: false }
  const dot = a.dir.x * b.dir.x + a.dir.y * b.dir.y
  const straight = dot < -0.98
  if (straight) return { allowed: true, straight: true }
  if (railCurvePairs.has(curvePairKey(nodeId, edgeA, edgeB))) {
    return { allowed: true, straight: false }
  }
  return { allowed: false, straight: false }
}

export const rotatePoint = (p: Vec, seat: Seat): Vec => {
  switch (seat) {
    case 0:
      return p
    case 1:
      return { x: -p.y, y: p.x }
    case 2:
      return { x: -p.x, y: -p.y }
    case 3:
      return { x: p.y, y: -p.x }
  }
}

export const rotatedNodePos = (node: BoardNode, seat: Seat): Vec => rotatePoint({ x: node.x, y: node.y }, seat)

export const seatIsVertical = (seat: Seat, viewSeat: Seat): boolean => {
  const center = rotatePoint(homeCenter(seat), viewSeat)
  return Math.abs(center.x) > Math.abs(center.y)
}

// 左右两家文字整体旋转：-1 表示位于屏幕左侧，1 表示右侧，0 表示上下家
export const seatTilt = (seat: Seat, viewSeat: Seat): -1 | 0 | 1 => {
  const center = rotatePoint(homeCenter(seat), viewSeat)
  if (Math.abs(center.x) <= Math.abs(center.y)) return 0
  return center.x < 0 ? -1 : 1
}

export const createEmptyBoard = (): Board => {
  const board: Board = {}
  for (const node of nodes) board[node.id] = null
  return board
}

export const boardFromLayouts = (layouts: Record<Seat, Layout>): Board => {
  const board = createEmptyBoard()
  const counters: Record<string, number> = {}
  for (const seat of [0, 1, 2, 3] as const) {
    for (const [nodeId, pieceType] of Object.entries(layouts[seat])) {
      const counterKey = `${seat}-${pieceType}`
      const n = counters[counterKey] ?? 0
      counters[counterKey] = n + 1
      board[nodeId] = { id: `${seat}-${pieceType}-${n}`, type: pieceType as PieceType, owner: seat }
    }
  }
  return board
}
