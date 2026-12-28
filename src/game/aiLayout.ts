import { homeNodeId, hqNodeIds, nodesById, nonCampNodeIds, railNodeIds } from './board.ts'
import { PIECE_DEFS } from './pieces.ts'
import { shuffle, type Rng } from './setup.ts'
import type { Layout, PieceType, Seat } from './types.ts'

type Coord = [number, number]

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

// 行营围出的四个内部公路格：相对安全，适合第三颗工兵待机与机动
const INTERIOR_COORDS: Coord[] = [
  [2, 2],
  [3, 1],
  [3, 3],
  [4, 2],
]
// 第一排（前沿）只把工兵放在第 2、4 号公路位，便于出动且不占中间 / 两边
const FRONT_ENGINEER_COORDS: Coord[] = [
  [5, 1],
  [5, 3],
]
const ENGINEER_SAFE_COORDS: Coord[] = [...INTERIOR_COORDS, ...FRONT_ENGINEER_COORDS]

const isSameCoord = (a: Coord, b: Coord): boolean => a[0] === b[0] && a[1] === b[1]

const isInterior = (coord: Coord): boolean =>
  INTERIOR_COORDS.some((item) => isSameCoord(item, coord))

/**
 * 剩余棋子按位置偏好填充：
 * - 中坚棋子留在中前场，小棋承担前场；
 * - 工兵和高机动棋子靠铁路；
 * - 大棋若未显式落位，作为兜底仍偏向中前场。
 */
const pieceNodeWeight = (type: PieceType, nodeId: string): number => {
  const node = nodesById[nodeId]
  const onRail = railNodeIds.has(nodeId)
  const back = node.r <= 1
  const front = node.r === 5
  switch (type) {
    case 'commander':
    case 'armyCommander':
      return 0.4 + (onRail ? 2 : 0) + (node.r === 3 || node.r === 4 ? 3 : 0) + (back ? -2 : 0)
    case 'divisionCommander':
      return 0.6 + (onRail ? 2 : 0) + (node.r >= 2 && node.r <= 4 ? 3 : 0) + (front ? -2 : 0)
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
    default:
      return 1
  }
}

export type FormationId =
  | 'doubleWing'
  | 'mixedWing'
  | 'ironGuard'
  | 'flankRush'
  | 'centerSpear'
  | 'steelFortress'
  | 'leftHook'
  | 'rightHook'
  | 'ironWedge'
  | 'twinBastion'
  | 'staggeredLine'
  | 'ambush'

export const FORMATION_IDS: FormationId[] = [
  'doubleWing',
  'mixedWing',
  'ironGuard',
  'flankRush',
  'centerSpear',
  'steelFortress',
  'leftHook',
  'rightHook',
  'ironWedge',
  'twinBastion',
  'staggeredLine',
  'ambush',
]

export type FormationTrait =
  | 'balanced'
  | 'offense'
  | 'defense'
  | 'flank'
  | 'center'
  | 'bombHeavy'
  | 'deepGuard'

export const FORMATION_TRAITS: Record<FormationId, FormationTrait[]> = {
  doubleWing: ['balanced', 'flank'],
  mixedWing: ['balanced', 'flank', 'offense'],
  ironGuard: ['defense', 'center'],
  flankRush: ['offense', 'flank'],
  centerSpear: ['offense', 'center'],
  steelFortress: ['defense', 'deepGuard', 'bombHeavy'],
  leftHook: ['offense', 'flank'],
  rightHook: ['offense', 'flank'],
  ironWedge: ['offense', 'center', 'balanced'],
  twinBastion: ['defense', 'bombHeavy', 'deepGuard'],
  staggeredLine: ['balanced', 'center'],
  ambush: ['defense', 'flank', 'deepGuard'],
}

interface FormationSpec {
  id: FormationId
  // 固定“师长 + 身后炸弹”配合的候选行权重（只在前三排）
  anchorRows: Array<[number, number]>
  // 司令 / 军长 / 第二名师长的候选行权重（只在前三排）
  bigRows: Array<[number, number]>
  // 0..1：越高越偏边路，越低越偏中路
  flankBias: number
  // -1..1：负数偏左翼（低列号），正数偏右翼（高列号）
  sideBias?: number
  // 第二颗炸弹继续贴近另一名师长的概率
  secondBombPair: number
  // 0..1：越高其余两颗地雷越偏向边路
  mineEdgeBias?: number
  // 0..1：越高司令 / 军长 / 师长之间越倾向于拉开距离
  spreadBigs?: number
}

// 八套阵型倾向：只固定关键结构（军旗、角雷、师长后炸弹），
// 具体落点在候选区域内随机，并叠加随机变体避免每局棋子位置完全一样。
const FORMATIONS: Record<FormationId, FormationSpec> = {
  doubleWing: {
    id: 'doubleWing',
    anchorRows: [
      [3, 1],
      [4, 1.3],
      [5, 0.8],
    ],
    bigRows: [
      [3, 0.8],
      [4, 1.6],
      [5, 0.8],
    ],
    flankBias: 0.8,
    secondBombPair: 0.65,
  },
  mixedWing: {
    id: 'mixedWing',
    anchorRows: [
      [3, 1],
      [4, 1],
      [5, 0.6],
    ],
    bigRows: [
      [3, 0.9],
      [4, 1.4],
      [5, 0.7],
    ],
    flankBias: 0.5,
    secondBombPair: 0.45,
  },
  ironGuard: {
    id: 'ironGuard',
    anchorRows: [
      [3, 1],
      [4, 1.2],
      [5, 0.35],
    ],
    bigRows: [
      [3, 1.1],
      [4, 1.1],
      [5, 0.4],
    ],
    flankBias: 0.2,
    secondBombPair: 0.35,
  },
  flankRush: {
    id: 'flankRush',
    anchorRows: [
      [4, 1],
      [5, 0.9],
      [3, 0.7],
    ],
    bigRows: [
      [3, 0.6],
      [4, 1.5],
      [5, 0.8],
    ],
    flankBias: 0.9,
    secondBombPair: 0.7,
  },
  centerSpear: {
    id: 'centerSpear',
    anchorRows: [
      [4, 1.3],
      [5, 1],
      [3, 0.6],
    ],
    bigRows: [
      [4, 1.4],
      [5, 1.1],
      [3, 0.8],
    ],
    flankBias: 0.15,
    secondBombPair: 0.5,
  },
  steelFortress: {
    id: 'steelFortress',
    anchorRows: [
      [3, 1.2],
      [4, 1.1],
      [5, 0.25],
    ],
    bigRows: [
      [3, 1.3],
      [4, 1.2],
      [5, 0.3],
    ],
    flankBias: 0.35,
    secondBombPair: 0.8,
  },
  leftHook: {
    id: 'leftHook',
    anchorRows: [
      [4, 1.2],
      [3, 1],
      [5, 0.7],
    ],
    bigRows: [
      [4, 1.3],
      [3, 1.1],
      [5, 0.7],
    ],
    flankBias: 0.6,
    sideBias: -0.8,
    secondBombPair: 0.55,
  },
  rightHook: {
    id: 'rightHook',
    anchorRows: [
      [4, 1.2],
      [3, 1],
      [5, 0.7],
    ],
    bigRows: [
      [4, 1.3],
      [3, 1.1],
      [5, 0.7],
    ],
    flankBias: 0.6,
    sideBias: 0.8,
    secondBombPair: 0.55,
  },
  ironWedge: {
    id: 'ironWedge',
    anchorRows: [
      [4, 1.2],
      [5, 1.1],
      [3, 0.6],
    ],
    bigRows: [
      [4, 1.3],
      [5, 1.1],
      [3, 0.7],
    ],
    flankBias: 0.25,
    secondBombPair: 0.6,
    mineEdgeBias: 0.5,
    spreadBigs: 0.7,
  },
  twinBastion: {
    id: 'twinBastion',
    anchorRows: [
      [3, 1.25],
      [4, 1.1],
      [5, 0.3],
    ],
    bigRows: [
      [3, 1.25],
      [4, 1.15],
      [5, 0.35],
    ],
    flankBias: 0.45,
    secondBombPair: 0.8,
    mineEdgeBias: 0.8,
    spreadBigs: 0.8,
  },
  staggeredLine: {
    id: 'staggeredLine',
    anchorRows: [
      [3, 0.8],
      [4, 1.2],
      [5, 0.9],
    ],
    bigRows: [
      [3, 0.85],
      [4, 1.25],
      [5, 0.85],
    ],
    flankBias: 0.35,
    secondBombPair: 0.5,
    mineEdgeBias: 0.4,
    spreadBigs: 0.6,
  },
  ambush: {
    id: 'ambush',
    anchorRows: [
      [3, 1.2],
      [4, 1],
      [5, 0.4],
    ],
    bigRows: [
      [3, 1.2],
      [4, 1.1],
      [5, 0.5],
    ],
    flankBias: 0.55,
    secondBombPair: 0.7,
    mineEdgeBias: 0.9,
    spreadBigs: 0.5,
  },
}

const FORMATION_WEIGHTS: Array<[FormationId, number]> = [
  ['doubleWing', 0.16],
  ['mixedWing', 0.12],
  ['ironGuard', 0.11],
  ['flankRush', 0.1],
  ['centerSpear', 0.1],
  ['steelFortress', 0.09],
  ['leftHook', 0.07],
  ['rightHook', 0.07],
  ['ironWedge', 0.06],
  ['twinBastion', 0.06],
  ['staggeredLine', 0.03],
  ['ambush', 0.03],
]

const chooseFormationId = (rng: Rng): FormationId =>
  pickWeighted(FORMATION_WEIGHTS, ([, weight]) => weight, rng)[0]

// 随机变体：在保留阵型倾向的基础上扰动行权重、侧翼偏向、炸弹配合与落点分布
interface FormationVariant {
  anchorRows: Array<[number, number]>
  bigRows: Array<[number, number]>
  flankBias: number
  sideBias: number
  secondBombPair: number
  mineEdgeBias: number
  spreadBigs: number
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

const randomizeFormation = (spec: FormationSpec, rng: Rng): FormationVariant => {
  const jitterRows = (rows: Array<[number, number]>): Array<[number, number]> =>
    rows.map(
      ([row, weight]) =>
        [row, Math.max(0.05, weight * (0.75 + rng() * 0.5))] as [number, number],
    )
  return {
    anchorRows: jitterRows(spec.anchorRows),
    bigRows: jitterRows(spec.bigRows),
    flankBias: clamp(spec.flankBias + (rng() - 0.5) * 0.25, 0, 1),
    sideBias: clamp((spec.sideBias ?? 0) + (rng() - 0.5) * 0.25, -1, 1),
    secondBombPair: clamp(spec.secondBombPair + (rng() - 0.5) * 0.2, 0, 1),
    mineEdgeBias: clamp((spec.mineEdgeBias ?? 0.5) + (rng() - 0.5) * 0.3, 0, 1),
    spreadBigs: clamp((spec.spreadBigs ?? 0.5) + (rng() - 0.5) * 0.3, 0, 1),
  }
}

const rowWeight = (rows: Array<[number, number]>, row: number): number =>
  rows.find(([value]) => value === row)?.[1] ?? 0.05

const columnWeight = (column: number, flankBias: number, sideBias: number): number => {
  let weight = 1
  if (column === 0 || column === 4) weight = 0.5 + flankBias * 1.5
  else if (column === 2) weight = 1.4 - flankBias * 0.7
  if (column !== 2 && sideBias !== 0) {
    weight *= 1 + sideBias * ((column - 2) / 2) * 0.6
  }
  return Math.max(0.15, weight)
}

/**
 * 规则化 AI 阵型：
 * - 军旗放在一个大本营，另一个大本营固定放排长；
 * - 三颗地雷集中在倒数第二排：随机一个角落固定，另外两颗在剩余列随机；
 * - 固定保留一组“师长 + 身后炸弹”的配合，但具体落点在候选区域随机；
 * - 司令 / 军长 / 师长尽量放在前三排（第三至第五排），避免长期缩在后场；
 * - 一颗工兵固定在第一排第 2 / 4 号公路位（随机二选一），另外两颗放在行营内部公路格；
 * - 其余棋子按位置权重加随机扰动填充，保证每局阵型有变化。
 */
export const createAiLayout = (
  seat: Seat,
  rng: Rng = Math.random,
  formation?: FormationId,
): Layout => {
  const template = FORMATIONS[formation ?? chooseFormationId(rng)]
  const spec = randomizeFormation(template, rng)
  const layout: Layout = {}
  const seatNodes = nonCampNodeIds[seat]
  const hqs = hqNodeIds.filter((nodeId) => nodesById[nodeId].seat === seat)
  const flagNode = pickWeighted(hqs, () => 1, rng)
  layout[flagNode] = 'flag'

  // 另一个大本营固定用排长占位
  const otherHq = hqs.find((nodeId) => nodeId !== flagNode)
  const pool = remainingPieces()
  if (otherHq) {
    layout[otherHq] = 'platoonCommander'
    removePiece(pool, 'platoonCommander')
  }

  // 地雷集中在倒数第二排：随机一个角落固定，另外两颗在剩余列按边路 / 中路偏好抽取
  const cornerColumn = rng() < 0.5 ? 0 : 4
  const mineColumnPool = [0, 1, 2, 3, 4].filter((column) => column !== cornerColumn)
  const remainingMineColumns: number[] = []
  while (remainingMineColumns.length < 2 && mineColumnPool.length > 0) {
    const column = pickWeighted(
      mineColumnPool,
      (item) =>
        item === 0 || item === 4
          ? 1 + spec.mineEdgeBias * 1.8
          : 1 + (1 - spec.mineEdgeBias) * 0.8,
      rng,
    )
    remainingMineColumns.push(column)
    mineColumnPool.splice(mineColumnPool.indexOf(column), 1)
  }
  for (const column of [cornerColumn, ...remainingMineColumns]) {
    layout[homeNodeId(seat, 1, column)] = 'mine'
  }

  const nodeIdOf = (coord: Coord): string => homeNodeId(seat, coord[0], coord[1])
  const isFreeNormal = (coord: Coord): boolean => {
    if (coord[0] < 0 || coord[0] > 5 || coord[1] < 0 || coord[1] > 4) return false
    const nodeId = nodeIdOf(coord)
    const node = nodesById[nodeId]
    return Boolean(node && node.seat === seat && node.kind === 'normal' && !layout[nodeId])
  }
  const place = (type: PieceType, coord: Coord): boolean => {
    if (!isFreeNormal(coord)) return false
    layout[nodeIdOf(coord)] = type
    return true
  }

  // 工兵：一颗固定在第一排第 2 / 4 号位（随机二选一），另外两颗放在行营内部公路格
  const engineerCoords: Coord[] = []
  const takeEngineer = (candidates: Coord[], weightOf: (coord: Coord) => number): void => {
    const free = candidates.filter(isFreeNormal)
    if (free.length === 0) return
    const coord = pickWeighted(free, weightOf, rng)
    if (place('engineer', coord)) {
      engineerCoords.push(coord)
      removePiece(pool, 'engineer')
    }
  }
  takeEngineer([FRONT_ENGINEER_COORDS[rng() < 0.5 ? 0 : 1]], () => 1)
  for (const coord of shuffle(INTERIOR_COORDS, rng).slice(0, 2)) {
    takeEngineer([coord], () => 1)
  }
  if (engineerCoords.length < 3) {
    const remainingSafe = ENGINEER_SAFE_COORDS.filter(
      (coord) => !engineerCoords.some((item) => isSameCoord(item, coord)),
    )
    while (engineerCoords.length < 3 && remainingSafe.length > 0) {
      const free = remainingSafe.filter(isFreeNormal)
      if (free.length === 0) break
      const coord = pickWeighted(
        free,
        (item) => (isInterior(item) ? 2.6 : 1),
        rng,
      )
      place('engineer', coord)
      engineerCoords.push(coord)
      removePiece(pool, 'engineer')
      const index = remainingSafe.findIndex((item) => isSameCoord(item, coord))
      if (index >= 0) remainingSafe.splice(index, 1)
    }
  }

  // 固定一组“师长 + 身后炸弹”：只在前三排落点，具体位置随每局变化
  const anchorCandidates: Array<{ division: Coord; bomb: Coord; weight: number }> = []
  for (let r = 3; r <= 5; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      const division: Coord = [r, c]
      const bomb: Coord = [r - 1, c]
      if (!isFreeNormal(division) || !isFreeNormal(bomb)) continue
      let weight = rowWeight(spec.anchorRows, r) * columnWeight(c, spec.flankBias, spec.sideBias)
      // 第一排的师长配合更激进，降低出现概率
      if (r === 5) weight *= 0.7
      anchorCandidates.push({ division, bomb, weight })
    }
  }
  const placedBigs: Coord[] = []
  if (anchorCandidates.length > 0) {
    const anchor = pickWeighted(anchorCandidates, (item) => item.weight, rng)
    if (place('divisionCommander', anchor.division)) {
      removePiece(pool, 'divisionCommander')
      placedBigs.push(anchor.division)
    }
    place('bomb', anchor.bomb)
  }

  const bigCandidates = (rows: Array<[number, number]>, allowFront: boolean): Coord[] => {
    const result: Coord[] = []
    for (const [row] of rows) {
      if (!allowFront && row === 5) continue
      for (let c = 0; c < 5; c += 1) {
        const coord: Coord = [row, c]
        if (isFreeNormal(coord)) result.push(coord)
      }
    }
    return result
  }
  const bigWeight = (coord: Coord, rows: Array<[number, number]>): number => {
    let weight =
      rowWeight(rows, coord[0]) * columnWeight(coord[1], spec.flankBias, spec.sideBias)
    if (placedBigs.length > 0) {
      const distance = Math.min(
        ...placedBigs.map(
          (item) => Math.abs(item[0] - coord[0]) + Math.abs(item[1] - coord[1]),
        ),
      )
      if (distance <= 2) {
        weight *= 1 - spec.spreadBigs * 0.45 * (1 - (distance - 1) / 2)
      }
    }
    return Math.max(0.05, weight)
  }

  // 司令 / 军长尽量往前三排（第三至第五排）靠，避免每局都缩在后场
  const leaderRows = spec.bigRows.filter(([row]) => row >= 3 && row <= 5)
  const commanderCandidates = bigCandidates(leaderRows, true)
  if (commanderCandidates.length > 0) {
    const coord = pickWeighted(
      commanderCandidates,
      (item) => bigWeight(item, leaderRows),
      rng,
    )
    if (place('commander', coord)) {
      removePiece(pool, 'commander')
      placedBigs.push(coord)
    }
  }
  const armyCandidates = bigCandidates(leaderRows, true)
  if (armyCandidates.length > 0) {
    const coord = pickWeighted(armyCandidates, (item) => bigWeight(item, leaderRows), rng)
    if (place('armyCommander', coord)) {
      removePiece(pool, 'armyCommander')
      placedBigs.push(coord)
    }
  }

  // 第二名师长：同样只在前三排随机落点
  let secondDivision: Coord | null = null
  const divisionCandidates = bigCandidates(spec.bigRows, true)
  if (divisionCandidates.length > 0) {
    const coord = pickWeighted(
      divisionCandidates,
      (item) => bigWeight(item, spec.bigRows),
      rng,
    )
    if (place('divisionCommander', coord)) {
      secondDivision = coord
      removePiece(pool, 'divisionCommander')
      placedBigs.push(coord)
    }
  }

  // 第二颗炸弹：优先继续贴近师长，否则在后方 / 中路随机威慑
  let secondBombPlaced = false
  if (secondDivision && rng() < spec.secondBombPair) {
    const behind: Coord = [secondDivision[0] - 1, secondDivision[1]]
    if (isFreeNormal(behind)) secondBombPlaced = place('bomb', behind)
  }
  if (!secondBombPlaced) {
    const bombCandidates: Coord[] = []
    for (let r = 0; r <= 4; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        const coord: Coord = [r, c]
        if (isFreeNormal(coord)) bombCandidates.push(coord)
      }
    }
    if (bombCandidates.length > 0) {
      const coord = pickWeighted(
        bombCandidates,
        (item) => {
          const frontNodeId = nodeIdOf([item[0] + 1, item[1]])
          const frontType = layout[frontNodeId]
          const behindBig =
            frontType === 'divisionCommander' || frontType === 'armyCommander'
          return (item[0] >= 2 ? 1.4 : 0.8) + (behindBig ? 2 : 0)
        },
        rng,
      )
      place('bomb', coord)
    }
  }

  // 剩余棋子按位置权重填充，叠加随机扰动，避免同一阵型每局落点完全相同
  for (const type of pool) {
    const candidates = seatNodes.filter(
      (nodeId) => !layout[nodeId] && nodesById[nodeId].kind === 'normal',
    )
    if (candidates.length === 0) break
    const nodeId = pickWeighted(
      candidates,
      (id) => pieceNodeWeight(type, id) * (0.6 + rng() * 0.8),
      rng,
    )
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

// 单机、本地热座与联机：四家阵型都从 AI 阵型池随机，玩家不再使用纯随机散阵
// 单机 AI 对真人座位仍使用通用信念先验，避免利用固定阵型结构读取玩家落子
export const AI_LAYOUT_SEATS: readonly Seat[] = [1, 2, 3]

export const createAiGameLayouts = (rng: Rng = Math.random): Record<Seat, Layout> => ({
  0: createAiLayout(0, rng),
  1: createAiLayout(1, rng),
  2: createAiLayout(2, rng),
  3: createAiLayout(3, rng),
})
