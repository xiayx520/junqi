import {
  homeNodeId,
  nodesById,
  railEdgeById,
  railIncidence,
  railNodeIds,
  railTransition,
  roadAdjacency,
} from './board.ts'
import { resolveCombat } from './engine.ts'
import { PIECE_DEFS, PIECE_ORDER } from './pieces.ts'
import { canSeePiece, visibleSeats } from './view.ts'
import type {
  Board,
  GameState,
  MoveRecord,
  Piece,
  PieceType,
  Seat,
  Team,
  VisibilityMode,
} from './types.ts'

type TypeCounts = Partial<Record<PieceType, number>>

export type LayoutPriorMode = 'ai' | 'general'

export interface BeliefOptions {
  // 单机电脑使用规则化 AI 阵型，启用较强的布局位置先验；
  // 联机代管默认保留温和通用先验，避免过度假设真人自定义阵型。
  layoutPrior?: LayoutPriorMode
  // 只有这些座位使用规则化 AI 阵型；其余隐藏座位回退通用先验（例如单机玩家座位）
  layoutPriorSeats?: readonly Seat[]
}

export interface HiddenSeatBelief {
  nodes: string[]
  // 该座位暗子剩余可能棋种的数量（已剔除本家可见棋子与公开阵亡棋种）
  counts: TypeCounts
  // 每个暗子落点允许的棋种，结合军旗/地雷/炸弹位置与战报推断
  allowed: Map<string, PieceType[]>
  // 走子行为似然权重：在 allowed 基础上调整抽样概率，而不是直接排除
  weights: Map<string, TypeCounts>
  // 全局约束后的棋种边际概率：每个落点各棋种概率和为 1，
  // 同一座位各落点的某棋种概率之和等于该棋种剩余期望数量。
  probabilities: Map<string, TypeCounts>
  flagNodes: string[]
}

export interface BeliefModel {
  hidden: Map<Seat, string[]>
  seats: Map<Seat, HiddenSeatBelief>
  // 已知战报，供粒子滤波按走子证据重新加权
  evidence: MoveRecord[]
}

const collectHidden = (
  game: GameState,
  viewer: Seat,
  visibility: VisibilityMode,
  context: { eliminated: Record<Seat, boolean>; teams?: Record<Seat, Team> },
): Map<Seat, string[]> => {
  const hidden = new Map<Seat, string[]>()
  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (!piece) continue
    // 与 getLegalMoves 一致：不在节点表内的畸形棋子直接跳过，不参与信念推断
    if (!nodesById[nodeId]) continue
    if (canSeePiece(piece, viewer, visibility, game.revealedFlags, context)) continue
    const list = hidden.get(piece.owner) ?? []
    list.push(nodeId)
    hidden.set(piece.owner, list)
  }
  return hidden
}

// 汇总历史战报；按步数去重，只保留每步最新记录
export const collectHistoryRecords = (
  game: GameState,
  history: GameState[] = [],
  records: MoveRecord[] = [],
): MoveRecord[] => {
  const byIndex = new Map<number, MoveRecord>()
  records.forEach((record) => byIndex.set(record.index, record))
  if (records.length === 0) {
    for (const state of history) {
      if (state.record) byIndex.set(state.record.index, state.record)
    }
  }
  if (game.record) byIndex.set(game.record.index, game.record)
  const result: MoveRecord[] = []
  byIndex.forEach((record) => result.push(record))
  return result.sort((a, b) => a.index - b.index)
}

// 普通棋子只能沿铁路直行或在弧形弯道转弯；若某一步只有工兵能走通，
// 说明这枚暗子确定是工兵（这里只看线路规则，不关心当时的棋子阻挡）
const onlyEngineerRailMove = (from: string, to: string): boolean => {
  if (from === to) return false
  if ((roadAdjacency[from] ?? []).includes(to)) return false
  if (!railIncidence[from]?.length || !railIncidence[to]?.length) return false
  const walk = (current: string, prevEdgeId: string, visited: Set<string>): boolean => {
    const edge = railEdgeById[prevEdgeId]
    const next = edge.a === current ? edge.b : edge.a
    if (next === to) return true
    // 大本营可以进入但不能穿过，与正常铁路走法保持一致
    const nextNode = nodesById[next]
    if (!nextNode) return false
    if (nextNode.kind === 'hq') return false
    const key = `${next}|${prevEdgeId}`
    if (visited.has(key)) return false
    visited.add(key)
    for (const inc of railIncidence[next] ?? []) {
      if (inc.edgeId === prevEdgeId) continue
      if (!railTransition(next, prevEdgeId, inc.edgeId).allowed) continue
      if (walk(next, inc.edgeId, visited)) return true
    }
    return false
  }
  for (const inc of railIncidence[from] ?? []) {
    if (walk(from, inc.edgeId, new Set())) return false
  }
  return true
}

const emptyCounts = (): TypeCounts => {
  const counts: TypeCounts = {}
  for (const type of PIECE_ORDER) counts[type] = PIECE_DEFS[type].count
  return counts
}

// 与 createAiLayout 一致的工兵固定落点：第一排 2/4 号公路位 + 四个行营内部公路格
const isAiEngineerSafeNode = (row: number, col: number): boolean =>
  (row === 5 && (col === 1 || col === 3)) ||
  (row === 2 && col === 2) ||
  (row === 3 && (col === 1 || col === 3)) ||
  (row === 4 && col === 2)

// 初始布阵位置先验。只对未移动过的棋子使用：移动后的落点由走子证据决定，
// 不能把 AI 初始阵型的固定落点强加到已经离开原位或移动过来的棋子上。
const layoutPositionPrior = (
  type: PieceType,
  nodeId: string,
  owner: Seat,
  mode: LayoutPriorMode,
): number => {
  const node = nodesById[nodeId]
  if (!node || node.seat !== owner) return 1
  const { r: row, c: col } = node
  if (mode === 'general') {
    // 温和通用先验：只表达基本布阵常识，避免对真人自定义阵型过度假设
    switch (type) {
      case 'mine':
        return row === 1 ? 1.25 : row === 0 ? 0.85 : 1
      case 'bomb':
        return row >= 2 && row <= 4 ? 1.12 : 0.88
      case 'engineer':
        return railNodeIds.has(nodeId) ? 1.1 : 0.96
      case 'commander':
      case 'armyCommander':
      case 'divisionCommander':
        return row >= 3 ? 1.15 : row <= 1 ? 0.84 : 1
      case 'brigadeCommander':
      case 'regimentCommander':
      case 'battalionCommander':
        return row >= 2 ? 1.04 : 0.96
      case 'companyCommander':
      case 'platoonCommander':
        return row === 5 ? 1.08 : row <= 1 ? 0.95 : 1
      default:
        return 1
    }
  }

  // 单机规则化 AI 阵型先验（来自 createAiLayout 的分布特征）
  switch (type) {
    case 'flag':
      return node.kind === 'hq' ? 1 : 0.1
    case 'mine':
      if (row === 1) return col === 0 || col === 4 ? 5.4 : 4.7
      return row === 0 ? 0.07 : 0.1
    case 'engineer':
      return isAiEngineerSafeNode(row, col) ? 12 : 0.08
    case 'bomb': {
      if (row > 4) return 0.03
      if (row < 2) return 0.28
      const base = 2.6
      const front = nodesById[homeNodeId(owner, row + 1, col)]
      // 炸弹常贴在大子身后；用位置结构近似“正前方是普通兵站且处在高三排”
      return front && front.kind === 'normal' ? base * 1.55 : base
    }
    case 'commander':
    case 'armyCommander':
    case 'divisionCommander':
      // AI 阵型中司令 / 军长 / 两枚师长只在前三排（第 3～5 排）
      return row >= 3 ? 3.6 : 0.04
    case 'brigadeCommander':
      return row >= 2 && row <= 4 ? 1.8 : row === 5 ? 1 : 0.35
    case 'regimentCommander':
    case 'battalionCommander':
      return row === 5 ? 2 : row >= 3 ? 1.7 : row === 2 ? 1 : 0.35
    case 'companyCommander':
      return row === 5 ? 2.4 : row >= 2 ? 1 : 0.28
    case 'platoonCommander':
      // 另一个大本营固定放排长
      if (node.kind === 'hq') return 9
      return row === 5 ? 2.4 : row >= 2 ? 1 : 0.28
    default:
      return 1
  }
}

// 用正式战斗结算反推阵亡暗子的候选棋种，不读取暗子的真实棋种字段
const inferencePiece = (type: PieceType): Piece => ({ id: '__infer__', type, owner: 0 })
const combatOutcomeOf = (attackerType: PieceType, defenderType: PieceType) =>
  resolveCombat(inferencePiece(attackerType), inferencePiece(defenderType)).outcome

const ATTACKING_TYPES = PIECE_ORDER.filter(
  (type) => type !== 'flag' && type !== 'mine' && type !== 'bomb',
)
const MOVABLE_TYPES = PIECE_ORDER.filter((type) => type !== 'flag' && type !== 'mine')

const attackerTypesLosingTo = (defenderType: PieceType): PieceType[] =>
  ATTACKING_TYPES.filter((type) => combatOutcomeOf(type, defenderType) === 'defenderWins')
const attackerTypesBothDieWith = (defenderType: PieceType): PieceType[] =>
  MOVABLE_TYPES.filter((type) => combatOutcomeOf(type, defenderType) === 'bothDie')
const defenderTypesLosingTo = (attackerType: PieceType): PieceType[] =>
  PIECE_ORDER.filter((type) => combatOutcomeOf(attackerType, type) === 'attackerWins')
const defenderTypesBothDieWith = (attackerType: PieceType): PieceType[] =>
  PIECE_ORDER.filter((type) => combatOutcomeOf(attackerType, type) === 'bothDie')

// 将阵亡未知棋子的期望数量按候选棋种/剩余数量扣减；扣减总量保持为 1
const consumeMass = (
  caps: TypeCounts,
  preferred: PieceType[],
  amount: number,
  allowedPool: readonly PieceType[] = PIECE_ORDER,
): number => {
  if (amount <= 1e-9) return 0
  let left = amount
  let guard = 0
  while (left > 1e-9 && guard < 16) {
    guard += 1
    const preferredPool = preferred.filter(
      (type) => allowedPool.includes(type) && (caps[type] ?? 0) > 1e-9,
    )
    const allPool = allowedPool.filter((type) => (caps[type] ?? 0) > 1e-9)
    const pool = preferredPool.length > 0 ? preferredPool : allPool
    if (pool.length === 0) break
    const total = pool.reduce((sum, type) => sum + Math.max(0, caps[type] ?? 0), 0)
    if (total <= 0) break
    const take = Math.min(left, total)
    for (const type of pool) {
      const cap = Math.max(0, caps[type] ?? 0)
      if (cap <= 0) continue
      caps[type] = Math.max(0, cap - take * (cap / total))
    }
    left -= take
  }
  return amount - left
}

const normalizeCounts = (caps: TypeCounts, targetTotal: number): TypeCounts => {
  for (const type of PIECE_ORDER) {
    const value = caps[type] ?? 0
    if (value < 1e-7) caps[type] = 0
  }
  const sum = PIECE_ORDER.reduce((acc, type) => acc + (caps[type] ?? 0), 0)
  const residual = sum - targetTotal
  if (Math.abs(residual) > 1e-7) {
    let largest: PieceType = 'flag'
    for (const type of PIECE_ORDER) {
      if ((caps[type] ?? 0) > (caps[largest] ?? 0)) largest = type
    }
    caps[largest] = Math.max(0, (caps[largest] ?? 0) - residual)
  }
  return caps
}

// 让剩余棋种期望与 allowed 硬约束相容：
// - 单值硬约束落点必须由该棋种承担，counts 至少抬升到强制节点数；
// - 抬升所需数量从仍有富余（counts > 强制下界）的棋种中扣除，保持总和等于暗子数；
// - 任一棋种不能超过允许它的落点数，超出的数量再分配给仍有容量（counts < 上界）的棋种；
// - 暗子中存在隐藏军旗时，不因收口扣减军旗期望，已为 1 的军旗保持恰为 1。
const reconcileCountsWithAllowed = (
  nodeIds: readonly string[],
  allowed: Map<string, PieceType[]>,
  counts: TypeCounts,
  hiddenFlag: boolean,
): void => {
  if (nodeIds.length === 0) return
  if (hiddenFlag) {
    // 存活隐藏军旗期望为 1 且唯一允许落点必然承担军旗：
    // 该落点不能再分给其他棋种，先锁定其 allowed，避免出现
    // “同一格既确定是军旗又必须分摊地雷等期望”的不可行边际。
    const flagSlots = nodeIds.filter((nodeId) =>
      (allowed.get(nodeId) ?? []).includes('flag'),
    )
    if (flagSlots.length === 1) {
      allowed.set(flagSlots[0], ['flag'])
    }
  }
  const lower: TypeCounts = {}
  const upper: TypeCounts = {}
  for (const type of PIECE_ORDER) {
    lower[type] = 0
    upper[type] = 0
  }
  for (const nodeId of nodeIds) {
    const list = allowed.get(nodeId) ?? []
    if (list.length === 0) continue
    for (const type of list) upper[type] = (upper[type] ?? 0) + 1
    if (list.length === 1) lower[list[0]] = (lower[list[0]] ?? 0) + 1
  }
  if (hiddenFlag && (upper.flag ?? 0) >= 1) {
    // 存活且未被判定阵亡的隐藏军旗必然存在：直接抬升下界到 1，
    // 由后续抬升 / 富余再平衡把被阵亡推断稀释的期望恢复到恰为 1。
    lower.flag = Math.max(lower.flag ?? 0, 1)
  }
  for (const type of PIECE_ORDER) {
    counts[type] = Math.max(0, counts[type] ?? 0)
  }

  let raised = 0
  for (const type of PIECE_ORDER) {
    const need = lower[type] ?? 0
    if ((counts[type] ?? 0) < need) {
      raised += need - (counts[type] ?? 0)
      counts[type] = need
    }
  }
  if (raised > 1e-9) {
    const slack: TypeCounts = {}
    let slackTotal = 0
    for (const type of PIECE_ORDER) {
      const value = Math.max(0, (counts[type] ?? 0) - (lower[type] ?? 0))
      slack[type] = value
      slackTotal += value
    }
    if (slackTotal > 1e-9) {
      for (const type of PIECE_ORDER) {
        const value = slack[type] ?? 0
        if (value <= 0) continue
        counts[type] = (counts[type] ?? 0) - raised * (value / slackTotal)
      }
    }
  }

  let excess = 0
  for (const type of PIECE_ORDER) {
    const cap = upper[type] ?? 0
    if ((counts[type] ?? 0) > cap) {
      excess += (counts[type] ?? 0) - cap
      counts[type] = cap
    }
  }
  if (excess > 1e-9) {
    const room: TypeCounts = {}
    let roomTotal = 0
    for (const type of PIECE_ORDER) {
      const value = Math.max(0, (upper[type] ?? 0) - (counts[type] ?? 0))
      room[type] = value
      roomTotal += value
    }
    if (roomTotal > 1e-9) {
      for (const type of PIECE_ORDER) {
        const value = room[type] ?? 0
        if (value <= 0) continue
        counts[type] = (counts[type] ?? 0) + excess * (value / roomTotal)
      }
    }
  }
  normalizeCounts(counts, nodeIds.length)
}

// 在“每个落点只能放一枚棋子 + 各棋种剩余数量固定”的联合约束下，
// 用矩阵缩放求各落点的棋种边际概率。
// 逐点独立归一化会把“5 个后排格里有 3 颗雷”误算成每个格都约 90% 是雷，
// 实际每格只有在 3/5 的全局约束下才接近 60%。
const computeMarginalProbabilities = (
  nodeIds: readonly string[],
  allowed: Map<string, PieceType[]>,
  counts: TypeCounts,
  weights: Map<string, TypeCounts>,
): Map<string, TypeCounts> => {
  const result = new Map<string, TypeCounts>()
  if (nodeIds.length === 0) return result
  const types = PIECE_ORDER.filter((type) => (counts[type] ?? 0) > 1e-9)
  if (types.length === 0) {
    const uniform: TypeCounts = { flag: 1 }
    nodeIds.forEach((nodeId) => result.set(nodeId, { ...uniform }))
    return result
  }
  const matrix = new Map<string, TypeCounts>()
  for (const nodeId of nodeIds) {
    const allowedTypes = (allowed.get(nodeId) ?? []).filter(
      (type) => (counts[type] ?? 0) > 1e-9,
    )
    const pool = allowedTypes.length > 0 ? allowedTypes : types
    const row: TypeCounts = {}
    const weight = weights.get(nodeId)
    for (const type of pool) {
      row[type] = Math.max(1e-6, weight?.[type] ?? 1)
    }
    matrix.set(nodeId, row)
  }

  const normalizeRow = (row: TypeCounts) => {
    let sum = 0
    for (const type of PIECE_ORDER) sum += row[type] ?? 0
    if (sum <= 0) return
    for (const type of PIECE_ORDER) {
      if ((row[type] ?? 0) > 0) row[type] = (row[type] as number) / sum
    }
  }

  for (let iteration = 0; iteration < 120; iteration += 1) {
    for (const nodeId of nodeIds) normalizeRow(matrix.get(nodeId) as TypeCounts)
    const columnSums: TypeCounts = {}
    for (const nodeId of nodeIds) {
      const row = matrix.get(nodeId) as TypeCounts
      for (const type of PIECE_ORDER) {
        const value = row[type] ?? 0
        if (value > 0) columnSums[type] = (columnSums[type] ?? 0) + value
      }
    }
    let maxDelta = 0
    const scales: TypeCounts = {}
    for (const type of types) {
      const target = counts[type] ?? 0
      const current = columnSums[type] ?? 0
      if (current <= 1e-12) continue
      maxDelta = Math.max(maxDelta, Math.abs(current - target))
      scales[type] = target / current
    }
    // 行已归一化时若列偏差已足够小就直接停止，避免最后一次列缩放破坏行和
    if (maxDelta < 4e-5) break
    for (const type of types) {
      const scale = scales[type]
      if (scale === undefined) continue
      for (const nodeId of nodeIds) {
        const row = matrix.get(nodeId) as TypeCounts
        const value = row[type]
        if (value && value > 0) row[type] = value * scale
      }
    }
  }

  for (const nodeId of nodeIds) {
    const row = matrix.get(nodeId) as TypeCounts
    normalizeRow(row)
    const cleaned: TypeCounts = {}
    for (const type of PIECE_ORDER) {
      const value = row[type] ?? 0
      if (value > 1e-6) cleaned[type] = value
    }
    result.set(nodeId, cleaned)
  }
  return result
}

/**
 * 根据当前可见局面与历史战报构建暗子信念：
 * - 记牌：从总棋种中扣除本家可见棋子与公开阵亡棋种，并扣除可推断的阵亡暗子期望
 * - 军旗：只可能位于未移动过的大本营；地雷 / 炸弹按布阵规则做硬约束
 * - 位置先验：单机 AI 阵型启用规则化位置权重，联机代管默认使用温和通用先验
 * - 战报：利用可见/可确认战报推断存活暗子强弱，并反推阵亡暗子的候选棋种
 */
export const buildBelief = (
  game: GameState,
  seat: Seat,
  visibility: VisibilityMode,
  history: GameState[] = [],
  records?: MoveRecord[],
  options: BeliefOptions = {},
): BeliefModel => {
  const priorMode: LayoutPriorMode = options.layoutPrior ?? 'general'
  const priorSeats = options.layoutPriorSeats ? new Set(options.layoutPriorSeats) : null
  const visible = visibleSeats(seat, visibility, {
    eliminated: game.eliminated,
    teams: game.teams,
  })
  const canKnow = (owner: Seat) => visible === null || visible.has(owner)
  const context = { eliminated: game.eliminated, teams: game.teams }
  const hidden = collectHidden(game, seat, visibility, context)
  const knownRecords = collectHistoryRecords(game, history, records)

  const movedIds = new Set<string>()
  const deadKnown: Partial<Record<Seat, TypeCounts>> = {}
  for (const record of knownRecords) {
    movedIds.add(record.pieceId)
    if (
      record.capturedOwner !== null &&
      record.capturedType !== null &&
      canKnow(record.capturedOwner)
    ) {
      const counts = (deadKnown[record.capturedOwner] ??= {})
      counts[record.capturedType] = (counts[record.capturedType] ?? 0) + 1
    }
  }

  const nodeByPieceId = new Map<string, string>()
  Object.entries(game.board).forEach(([nodeId, piece]) => {
    if (piece && nodesById[nodeId]) nodeByPieceId.set(piece.id, nodeId)
  })
  const movesByPiece = new Map<string, MoveRecord[]>()
  for (const record of knownRecords) {
    const list = movesByPiece.get(record.pieceId)
    if (list) list.push(record)
    else movesByPiece.set(record.pieceId, [record])
  }
  const lastTouchIndex = new Map<string, number>()
  knownRecords.forEach((record) => {
    lastTouchIndex.set(record.from, Math.max(lastTouchIndex.get(record.from) ?? 0, record.index))
    lastTouchIndex.set(record.to, Math.max(lastTouchIndex.get(record.to) ?? 0, record.index))
  })

  const seats = new Map<Seat, HiddenSeatBelief>()
  hidden.forEach((nodeIds, owner) => {
    const nodeSet = new Set(nodeIds)
    const ownerPriorMode: LayoutPriorMode =
      priorMode === 'ai' && (!priorSeats || priorSeats.has(owner)) ? 'ai' : 'general'
    const rawCounts = emptyCounts()
    for (const [nodeId, piece] of Object.entries(game.board)) {
      if (!piece || !nodesById[nodeId] || piece.owner !== owner || nodeSet.has(nodeId)) continue
      rawCounts[piece.type] = (rawCounts[piece.type] ?? 0) - 1
    }
    for (const type of PIECE_ORDER) {
      rawCounts[type] = (rawCounts[type] ?? 0) - (deadKnown[owner]?.[type] ?? 0)
    }

    const available = PIECE_ORDER.filter((type) => (rawCounts[type] ?? 0) > 0)
    const allowed = new Map<string, PieceType[]>()
    const flagNodes: string[] = []
    for (const nodeId of nodeIds) {
      const node = nodesById[nodeId]
      const piece = game.board[nodeId] as Piece | undefined
      if (!node || !piece) continue
      const moved = movedIds.has(piece.id)
      const types = available.filter((type) => {
        if ((type === 'flag' || type === 'mine') && moved) return false
        if (type === 'flag' && node.kind !== 'hq') return false
        // 初始布阵位置硬约束只作用于未移动暗子；已合法移动的炸弹/地雷不再受初始排数限制
        if (!moved && type === 'mine' && node.r > 1) return false
        if (!moved && type === 'bomb' && node.r > 4) return false
        return true
      })
      const list = types.length ? types : [...available]
      allowed.set(nodeId, list)
      if (list.includes('flag')) flagNodes.push(nodeId)
    }

    const deadInferences: Array<{ candidates: PieceType[]; fallback: PieceType[] }> = []
    const addDeadInference = (candidates: PieceType[], fallback: PieceType[]) => {
      const valid = candidates.filter((type) => (rawCounts[type] ?? 0) > 0)
      deadInferences.push({ candidates: valid.length > 0 ? valid : fallback, fallback })
    }

    // 遍历全部历史战报：只用公开归属与可确认一方的公开棋种推断，
    // 不读取仍处于暗子状态的真实 pieceType / capturedType。
    for (const record of knownRecords) {
      const attackerVisible = canKnow(record.seat)
      const defenderVisible =
        record.capturedOwner !== null && canKnow(record.capturedOwner)
      // 可见 / 可确认的进攻方失败：存活下来的暗子防守方一定比进攻方大（工兵对地雷除外）
      if (attackerVisible && record.outcome === 'defenderWins') {
        if (lastTouchIndex.get(record.to) !== record.index) continue
        const defender = game.board[record.to]
        if (!defender || defender.owner !== owner || !nodeSet.has(record.to)) continue
        const attackerRank = PIECE_DEFS[record.pieceType].rank
        const current = allowed.get(record.to) ?? []
        const filtered = current.filter((type) =>
          type === 'mine' ? attackerRank !== 1 : PIECE_DEFS[type].rank > attackerRank,
        )
        if (filtered.length) allowed.set(record.to, filtered)
        continue
      }
      // 暗子进攻获胜且存活：一定大于被吃掉的已知棋种；吃地雷则只能是工兵
      if (
        !attackerVisible &&
        record.outcome === 'attackerWins' &&
        defenderVisible &&
        record.capturedType !== null
      ) {
        const attackerNode = nodeByPieceId.get(record.pieceId)
        if (attackerNode && nodeSet.has(attackerNode)) {
          const piece = game.board[attackerNode]
          if (piece && piece.owner === owner) {
            const current = allowed.get(attackerNode) ?? []
            if (record.capturedType === 'mine') {
              if (current.includes('engineer')) allowed.set(attackerNode, ['engineer'])
            } else {
              const defenderRank = PIECE_DEFS[record.capturedType].rank
              const filtered = current.filter((type) => PIECE_DEFS[type].rank > defenderRank)
              if (filtered.length) allowed.set(attackerNode, filtered)
            }
          }
        }
        continue
      }

      // 暗子作为进攻方阵亡：用已知防守方棋种反推候选棋种
      if (
        record.seat === owner &&
        !attackerVisible &&
        (record.outcome === 'defenderWins' || record.outcome === 'bothDie')
      ) {
        if (record.outcome === 'defenderWins') {
          let knownDefenderType: PieceType | null = null
          if (lastTouchIndex.get(record.to) === record.index) {
            const defender = game.board[record.to]
            if (
              defender &&
              defender.owner !== owner &&
              canKnow(defender.owner)
            ) {
              knownDefenderType = defender.type
            }
          }
          addDeadInference(
            knownDefenderType ? attackerTypesLosingTo(knownDefenderType) : [],
            ATTACKING_TYPES,
          )
        } else {
          const knownDefenderType = defenderVisible ? record.capturedType : null
          addDeadInference(
            knownDefenderType ? attackerTypesBothDieWith(knownDefenderType) : [],
            MOVABLE_TYPES,
          )
        }
      }

      // 暗子作为防守方阵亡：用已知进攻方棋种反推候选棋种
      if (
        record.capturedOwner === owner &&
        !defenderVisible &&
        (record.outcome === 'attackerWins' ||
          record.outcome === 'bothDie' ||
          record.outcome === 'flagCaptured')
      ) {
        // 只有夺旗或明确标记 flagDown 的阵亡才指向军旗；
        // 其余阵亡候选池默认排除 flag，避免把存活隐藏军旗的期望稀释到 1 以下
        if (record.outcome === 'flagCaptured' || record.flagDown) {
          addDeadInference(['flag'], ['flag'])
        } else if (record.outcome === 'attackerWins') {
          const fallback = PIECE_ORDER.filter((type) => type !== 'flag' && type !== 'bomb')
          if (attackerVisible) {
            addDeadInference(defenderTypesLosingTo(record.pieceType), fallback)
          } else {
            addDeadInference([], fallback)
          }
        } else {
          const fallback = PIECE_ORDER.filter((type) => type !== 'flag')
          if (attackerVisible) {
            addDeadInference(
              defenderTypesBothDieWith(record.pieceType).filter((type) => type !== 'flag'),
              fallback,
            )
          } else {
            addDeadInference([], fallback)
          }
        }
      }
    }

    // 已阵亡但棋种未知的暗子会稀释 counts；按战报推断与先验数量扣除期望，
    // 让剩余棋种数量更接近当前仍在场上的暗子数，同时支持小数期望值。
    const remainingCaps: TypeCounts = { ...rawCounts }
    let deadLeft = Math.max(
      0,
      PIECE_ORDER.reduce((sum, type) => sum + (rawCounts[type] ?? 0), 0) - nodeIds.length,
    )
    for (const inference of deadInferences) {
      if (deadLeft <= 1e-9) break
      const take = Math.min(1, deadLeft)
      const preferred = inference.candidates.filter((type) => (remainingCaps[type] ?? 0) > 1e-9)
      deadLeft -= consumeMass(
        remainingCaps,
        preferred.length > 0 ? preferred : inference.fallback,
        take,
        inference.fallback,
      )
    }
    if (deadLeft > 1e-9) {
      deadLeft -= consumeMass(
        remainingCaps,
        PIECE_ORDER.filter((type) => type !== 'flag'),
        deadLeft,
        PIECE_ORDER.filter((type) => type !== 'flag'),
      )
    }
    const counts = normalizeCounts(remainingCaps, nodeIds.length)

    // 棋种期望被阵亡扣减为零后，同步收紧 allowed
    allowed.forEach((list, nodeId) => {
      const filtered = list.filter((type) => (counts[type] ?? 0) > 1e-9)
      if (filtered.length > 0) allowed.set(nodeId, filtered)
    })
    for (let index = flagNodes.length - 1; index >= 0; index -= 1) {
      const nodeId = flagNodes[index]
      if (!(allowed.get(nodeId) ?? []).includes('flag')) flagNodes.splice(index, 1)
    }

    // 走子行为似然：只有工兵能走的铁路弯道直接锁定工兵，
    // 其余行为只调整抽样权重，不做硬排除
    const weights = new Map<string, TypeCounts>()
    for (const nodeId of nodeIds) {
      const piece = game.board[nodeId] as Piece
      const moves = movesByPiece.get(piece.id) ?? []
      let list = allowed.get(nodeId) ?? []
      if (
        list.includes('engineer') &&
        moves.some((move) => onlyEngineerRailMove(move.from, move.to))
      ) {
        list = ['engineer']
        allowed.set(nodeId, list)
      }
      const weight: TypeCounts = {}
      const unmoved = moves.length === 0
      for (const type of list) {
        weight[type] = unmoved ? layoutPositionPrior(type, nodeId, owner, ownerPriorMode) : 1
      }
      // 炸弹一般留在后场威慑，移动次数越多越不像炸弹
      if ((weight.bomb ?? 0) > 0 && moves.length > 0) {
        weight.bomb = Math.max(0.2, 0.65 ** moves.length)
      }

      if (moves.length > 0) {
        const railMoves = moves.filter(
          (move) =>
            (railIncidence[move.from]?.length ?? 0) > 0 &&
            (railIncidence[move.to]?.length ?? 0) > 0,
        )
        const longRailMoves = railMoves.filter((move) => {
          const from = nodesById[move.from]
          const to = nodesById[move.to]
          return Boolean(from && to && Math.abs(from.r - to.r) + Math.abs(from.c - to.c) >= 3)
        }).length
        const nonRailMoves = moves.length - railMoves.length
        const backRowTouches = moves.filter((move) => {
          const from = nodesById[move.from]
          const to = nodesById[move.to]
          return (from?.r ?? 9) <= 1 || (to?.r ?? 9) <= 1
        }).length

        // 依赖铁路长距离调动的暗子更像工兵；纯公路机动、反复进出后排行列则降低
        if ((weight.engineer ?? 0) > 0) {
          let engineerWeight = weight.engineer as number
          if (railMoves.length > 0) {
            engineerWeight *= Math.min(
              3.2,
              1.15 + 0.22 * (railMoves.length - 1) + 0.28 * longRailMoves,
            )
          }
          if (nonRailMoves > 0) {
            engineerWeight *= Math.max(0.35, 0.86 ** nonRailMoves)
          }
          if (backRowTouches > 0) {
            engineerWeight *= Math.max(0.35, 0.82 ** backRowTouches)
          }
          weight.engineer = engineerWeight
        }

        // 多次进出后排行列的大子 / 中坚棋子更可能是后场棋子或工兵，软性降权
        if (backRowTouches > 0) {
          const backFactor = Math.max(0.3, 0.8 ** backRowTouches)
          for (const type of [
            'commander',
            'armyCommander',
            'divisionCommander',
            'brigadeCommander',
            'regimentCommander',
            'battalionCommander',
          ] as PieceType[]) {
            if ((weight[type] ?? 0) > 0) weight[type] = (weight[type] as number) * backFactor
          }
        }
      }
      weights.set(nodeId, weight)
    }

    // 强制约束与小数期望可能冲突：在计算边际概率与抽样前先做可行性收口
    reconcileCountsWithAllowed(nodeIds, allowed, counts, (rawCounts.flag ?? 0) > 0.5)

    // 军旗落点同步过滤为当前允许棋种
    const finalFlagNodes = flagNodes.filter((nodeId) =>
      (allowed.get(nodeId) ?? []).includes('flag'),
    )
    const probabilities = computeMarginalProbabilities(nodeIds, allowed, counts, weights)
    seats.set(owner, {
      nodes: nodeIds,
      counts,
      allowed,
      weights,
      probabilities,
      flagNodes: finalFlagNodes,
    })
  })

  return { hidden, seats, evidence: knownRecords }
}

const pickWeighted = (
  types: PieceType[],
  counts: TypeCounts,
  weights: TypeCounts | undefined,
  rng: () => number,
): PieceType => {
  const weightOf = (type: PieceType) => (counts[type] ?? 0) * (weights?.[type] ?? 1)
  let total = 0
  for (const type of types) total += weightOf(type)
  if (total <= 0) return types[Math.floor(rng() * types.length)] ?? 'engineer'
  let roll = rng() * total
  for (const type of types) {
    roll -= weightOf(type)
    if (roll <= 0) return type
  }
  return types[types.length - 1]
}

// 按信念抽样一个“可能的真实局面”，只用于 AI 推演，不读取暗子真实棋种
export const sampleBoardFromBelief = (
  game: GameState,
  belief: BeliefModel,
  rng: () => number,
): Board => {
  const board: Board = { ...game.board }
  belief.hidden.forEach((nodeIds, owner) => {
    const seatBelief = belief.seats.get(owner)
    if (!seatBelief) return
    const remaining: TypeCounts = { ...seatBelief.counts }
    const pending = nodeIds.filter((nodeId) => Boolean(nodesById[nodeId] && game.board[nodeId]))

    const removePending = (nodeId: string) => {
      const index = pending.indexOf(nodeId)
      if (index >= 0) pending.splice(index, 1)
    }

    // 先把军旗放到信念允许的大本营，避免把前沿暗子误判为军旗；
    // 军旗数量按整数 1 处理，放置后直接清零，避免浮点残差再次被抽中
    if ((remaining.flag ?? 0) >= 0.5) {
      const candidates = seatBelief.flagNodes.filter((nodeId) => pending.includes(nodeId))
      if (candidates.length > 0) {
        const flagNode = candidates[Math.floor(rng() * candidates.length)]
        const piece = game.board[flagNode] as Piece
        board[flagNode] = { ...piece, type: 'flag' }
        remaining.flag = 0
        removePending(flagNode)
      }
    }

    // 地雷的合法落点最受限制，先于普通棋种分配；
    // 可选棋种越少、越靠近候选军旗的暗子，越可能是地雷。
    // counts 可能因阵亡推断呈小数期望，按随机取整决定本轮分配数量。
    const mineExpected = remaining.mine ?? 0
    let minesToPlace = Math.floor(mineExpected)
    if (rng() < mineExpected - minesToPlace) minesToPlace += 1
    for (let placed = 0; placed < minesToPlace && (remaining.mine ?? 0) > 0; placed += 1) {
      const candidates: Array<{ nodeId: string; weight: number }> = []
      for (const nodeId of pending) {
        const allowed = seatBelief.allowed.get(nodeId) ?? []
        if (!allowed.includes('mine')) continue
        const nearFlag = seatBelief.flagNodes.some((flagNode) =>
          (roadAdjacency[flagNode] ?? []).includes(nodeId),
        )
        const weight =
          (seatBelief.weights.get(nodeId)?.mine ?? 1) *
          (1 / Math.max(1, allowed.length)) *
          (nearFlag ? 1.4 : 1)
        candidates.push({ nodeId, weight })
      }
      if (candidates.length === 0) break
      const total = candidates.reduce((sum, item) => sum + item.weight, 0)
      let roll = rng() * total
      let chosen = candidates[candidates.length - 1]
      for (const item of candidates) {
        roll -= item.weight
        if (roll <= 0) {
          chosen = item
          break
        }
      }
      const piece = game.board[chosen.nodeId] as Piece
      board[chosen.nodeId] = { ...piece, type: 'mine' }
      remaining.mine = (remaining.mine ?? 0) - 1
      removePending(chosen.nodeId)
    }
    // 本粒子已按随机取整确定整数地雷数，剩余小数期望不能再参与普通分配，
    // 否则同一枚地雷会被“期望取整 + 兜底抽样”重复抽中，导致地雷概率虚高。
    remaining.mine = 0

    // 先洗牌再按可选棋种数量升序分配，优先满足最受限制的落点，
    // 降低出现“唯一合法棋种被其他落点抢占”的概率。
    for (let i = pending.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1))
      ;[pending[i], pending[j]] = [pending[j], pending[i]]
    }
    pending.sort(
      (a, b) =>
        (seatBelief.allowed.get(a) ?? []).length - (seatBelief.allowed.get(b) ?? []).length,
    )

    for (const nodeId of pending) {
      const allowed = seatBelief.allowed.get(nodeId) ?? []
      const candidates = allowed.filter((type) => (remaining[type] ?? 0) > 0)
      const pool = candidates.length
        ? candidates
        : PIECE_ORDER.filter((type) => (remaining[type] ?? 0) > 0)
      const type = pickWeighted(
        pool.length ? pool : PIECE_ORDER,
        remaining,
        seatBelief.weights.get(nodeId),
        rng,
      )
      remaining[type] = (remaining[type] ?? 0) - 1
      const piece = game.board[nodeId] as Piece
      board[nodeId] = { ...piece, type }
    }
  })
  return board
}

interface ParticleEvidence {
  moves: number
  engineerOnly: boolean
  railMoves: number
}

// 把战报压缩成每个棋子 ID 的走子证据，避免每个粒子重复推导
const collectParticleEvidence = (records: MoveRecord[]): Map<string, ParticleEvidence> => {
  const evidence = new Map<string, ParticleEvidence>()
  for (const record of records) {
    const item = evidence.get(record.pieceId) ?? {
      moves: 0,
      engineerOnly: false,
      railMoves: 0,
    }
    item.moves += 1
    if (onlyEngineerRailMove(record.from, record.to)) item.engineerOnly = true
    if (
      (railIncidence[record.from]?.length ?? 0) > 0 &&
      (railIncidence[record.to]?.length ?? 0) > 0
    ) {
      item.railMoves += 1
    }
    evidence.set(record.pieceId, item)
  }
  return evidence
}

// 粒子只保留硬性走子能力校验与很轻的机动证据修正；
// 位置先验与主要走子权重已经在 sampleBoardFromBelief 的 proposal 中生效，
// 这里不再重复惩罚后排大子等 AI 阵型合法落点，避免与 ai 布局先验冲突。
const particleLogWeight = (
  belief: BeliefModel,
  board: Board,
  evidence: Map<string, ParticleEvidence>,
): number => {
  let log = 0
  for (const [owner, nodeIds] of belief.hidden) {
    if (!belief.seats.has(owner)) continue
    for (const nodeId of nodeIds) {
      const piece = board[nodeId]
      if (!piece) return Number.NEGATIVE_INFINITY
      const observed = evidence.get(piece.id)
      const moves = observed?.moves ?? 0
      // 地雷和军旗不可能移动；只有工兵能走的铁路弯道也只能是工兵
      if ((piece.type === 'mine' || piece.type === 'flag') && moves > 0) {
        return Number.NEGATIVE_INFINITY
      }
      if (observed?.engineerOnly) {
        if (piece.type !== 'engineer') return Number.NEGATIVE_INFINITY
        log += 0.2
      } else if (piece.type === 'engineer') {
        log += Math.min(0.4, (observed?.railMoves ?? 0) * 0.1)
      }
      if (piece.type === 'bomb' && moves > 0) {
        log -= Math.min(0.6, moves * 0.15)
      }
    }
  }
  return log
}

export interface BeliefSamplerOptions {
  // 粒子池越大，后验越稳定，但每回合首次采样成本越高
  poolSize?: number
}

/**
 * 历史加权粒子采样器：
 * - 先按当前信念生成一组候选局面（粒子）；
 * - 用全部已知战报的走子证据对粒子重新加权；
 * - 后续所有采样都从加权粒子池中抽取，而不是每回合重新独立随机。
 *
 * 这样同一个暗子在上一步走过铁路弯道后，后续搜索中仍会持续以更高概率
 * 被视为工兵，而不是只在当前回合生效一次。
 */
export const createBeliefSampler = (
  game: GameState,
  belief: BeliefModel,
  rng: () => number,
  options: BeliefSamplerOptions = {},
): (() => Board) => {
  const poolSize = Math.max(16, Math.min(160, options.poolSize ?? 64))
  const pool: Board[] = []
  for (let index = 0; index < poolSize; index += 1) {
    pool.push(sampleBoardFromBelief(game, belief, rng))
  }
  const evidence = collectParticleEvidence(belief.evidence)
  const logs = pool.map((board) => particleLogWeight(belief, board, evidence))
  const maxLog = Math.max(...logs)
  const weights = logs.map((log) =>
    Number.isFinite(log) ? Math.exp(log - maxLog) : 0,
  )
  const total = weights.reduce((sum, value) => sum + value, 0)

  const sampleUniform = () => pool[Math.floor(rng() * pool.length)]
  if (total <= 0) return sampleUniform

  return () => {
    let roll = rng() * total
    for (let index = 0; index < pool.length; index += 1) {
      roll -= weights[index]
      if (roll <= 0) return pool[index]
    }
    return pool[pool.length - 1]
  }
}

const hiddenAssignmentKey = (belief: BeliefModel, board: Board): string => {
  const parts: string[] = []
  const owners = [...belief.hidden.keys()].sort((a, b) => a - b)
  for (const owner of owners) {
    const nodes = [...(belief.hidden.get(owner) ?? [])].sort()
    for (const nodeId of nodes) parts.push(`${nodeId}:${board[nodeId]?.type ?? '-'}`)
  }
  return parts.join('|')
}

/**
 * 有限世界抽样去重：优先收集不同暗子配置的世界，降低重复局面带来的方差；
 * 若可能世界数量确实少于请求数量，则在尝试预算耗尽后回退补足重复项。
 */
export const sampleDistinctBoards = (
  drawBoard: () => Board,
  count: number,
  belief: BeliefModel,
): Board[] => {
  const target = Math.max(0, count)
  if (target === 0) return []
  if (belief.hidden.size === 0) {
    return Array.from({ length: target }, () => drawBoard())
  }
  const boards: Board[] = []
  const seen = new Set<string>()
  const attemptsBudget = Math.max(target * 6, 24)
  let attempts = 0
  while (boards.length < target && attempts < attemptsBudget) {
    const board = drawBoard()
    attempts += 1
    const key = hiddenAssignmentKey(belief, board)
    if (seen.has(key)) continue
    seen.add(key)
    boards.push(board)
  }
  while (boards.length < target) boards.push(drawBoard())
  return boards
}
