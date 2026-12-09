import {
  nodesById,
  railEdgeById,
  railIncidence,
  railTransition,
  roadAdjacency,
} from './board.ts'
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

export interface HiddenSeatBelief {
  nodes: string[]
  // 该座位暗子剩余可能棋种的数量（已剔除本家可见棋子与公开阵亡棋种）
  counts: TypeCounts
  // 每个暗子落点允许的棋种，结合军旗/地雷/炸弹位置与战报推断
  allowed: Map<string, PieceType[]>
  // 走子行为似然权重：在 allowed 基础上调整抽样概率，而不是直接排除
  weights: Map<string, TypeCounts>
  flagNodes: string[]
}

export interface BeliefModel {
  hidden: Map<Seat, string[]>
  seats: Map<Seat, HiddenSeatBelief>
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
    if (nodesById[next].kind === 'hq') return false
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

/**
 * 根据当前可见局面与历史战报构建暗子信念：
 * - 记牌：从总棋种中扣除本家可见棋子与公开阵亡棋种
 * - 军旗：只可能位于未移动过的大本营
 * - 地雷 / 炸弹：结合布阵规则限制在合法行数，移动过的棋子排除
 * - 战报：用“我方攻击结果 / 敌方击败我方”推断暗子强弱范围
 */
export const buildBelief = (
  game: GameState,
  seat: Seat,
  visibility: VisibilityMode,
  history: GameState[] = [],
  records?: MoveRecord[],
): BeliefModel => {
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
    if (piece) nodeByPieceId.set(piece.id, nodeId)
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
    const counts = emptyCounts()
    for (const [nodeId, piece] of Object.entries(game.board)) {
      if (!piece || piece.owner !== owner || nodeSet.has(nodeId)) continue
      counts[piece.type] = (counts[piece.type] ?? 0) - 1
    }
    for (const type of PIECE_ORDER) {
      counts[type] = (counts[type] ?? 0) - (deadKnown[owner]?.[type] ?? 0)
    }

    const available = PIECE_ORDER.filter((type) => (counts[type] ?? 0) > 0)
    const allowed = new Map<string, PieceType[]>()
    const flagNodes: string[] = []
    for (const nodeId of nodeIds) {
      const node = nodesById[nodeId]
      const piece = game.board[nodeId] as Piece
      const moved = movedIds.has(piece.id)
      const types = available.filter((type) => {
        if ((type === 'flag' || type === 'mine') && moved) return false
        if (type === 'flag' && node.kind !== 'hq') return false
        if (type === 'mine' && node.r > 1) return false
        if (type === 'bomb' && node.r > 4) return false
        return true
      })
      const list = types.length ? types : [...available]
      allowed.set(nodeId, list)
      if (list.includes('flag')) flagNodes.push(nodeId)
    }

    // 遍历全部历史战报，用公开战果反复缩小暗子可能棋种
    for (const record of knownRecords) {
      const attackerRank = PIECE_DEFS[record.pieceType].rank
      // 我方进攻失败：存活下来的防守方一定比进攻方大（工兵对地雷除外）
      if (record.seat === seat && record.outcome === 'defenderWins') {
        if (lastTouchIndex.get(record.to) !== record.index) continue
        const defender = game.board[record.to]
        if (!defender || defender.owner !== owner || !nodeSet.has(record.to)) continue
        const current = allowed.get(record.to) ?? []
        const filtered = current.filter((type) =>
          type === 'mine' ? attackerRank !== 1 : PIECE_DEFS[type].rank > attackerRank,
        )
        if (filtered.length) allowed.set(record.to, filtered)
        continue
      }
      // 敌方进攻获胜：活下来的进攻方一定大于被吃掉的已知棋种
      if (
        record.seat !== seat &&
        record.outcome === 'attackerWins' &&
        record.capturedOwner !== null &&
        record.capturedType !== null &&
        canKnow(record.capturedOwner)
      ) {
        const attackerNode = nodeByPieceId.get(record.pieceId)
        if (!attackerNode || !nodeSet.has(attackerNode)) continue
        const piece = game.board[attackerNode]
        if (!piece || piece.owner !== owner) continue
        const current = allowed.get(attackerNode) ?? []
        // 能吃掉我方地雷并存活下来的暗子只可能是工兵
        if (record.capturedType === 'mine') {
          if (current.includes('engineer')) allowed.set(attackerNode, ['engineer'])
          continue
        }
        const defenderRank = PIECE_DEFS[record.capturedType].rank
        const filtered = current.filter((type) => PIECE_DEFS[type].rank > defenderRank)
        if (filtered.length) allowed.set(attackerNode, filtered)
      }
    }

    // 走子行为似然：只有工兵能走的铁路弯道直接锁定工兵，
    // 其余行为只调整抽样权重，避免过度推断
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
      for (const type of list) weight[type] = 1
      // 炸弹一般留在后场威慑，移动次数越多越不像炸弹
      if ((weight.bomb ?? 0) > 0 && moves.length > 0) {
        weight.bomb = Math.max(0.2, 0.65 ** moves.length)
      }
      // 依赖铁路长距离调动的暗子更像工兵；多次机动继续累加权重
      const railMoves = moves.filter(
        (move) =>
          (railIncidence[move.from]?.length ?? 0) > 0 &&
          (railIncidence[move.to]?.length ?? 0) > 0,
      )
      if ((weight.engineer ?? 0) > 0 && railMoves.length > 0) {
        weight.engineer = Math.min(4, 1.5 * 1.25 ** (railMoves.length - 1))
      }
      weights.set(nodeId, weight)
    }

    // 军旗落点同步过滤为当前允许棋种
    const finalFlagNodes = flagNodes.filter((nodeId) =>
      (allowed.get(nodeId) ?? []).includes('flag'),
    )
    seats.set(owner, {
      nodes: nodeIds,
      counts,
      allowed,
      weights,
      flagNodes: finalFlagNodes,
    })
  })

  return { hidden, seats }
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
    const pending = [...nodeIds]

    const removePending = (nodeId: string) => {
      const index = pending.indexOf(nodeId)
      if (index >= 0) pending.splice(index, 1)
    }

    // 先把军旗放到信念允许的大本营，避免把前沿暗子误判为军旗
    if ((remaining.flag ?? 0) > 0) {
      const candidates = seatBelief.flagNodes.filter((nodeId) => pending.includes(nodeId))
      if (candidates.length > 0) {
        const flagNode = candidates[Math.floor(rng() * candidates.length)]
        const piece = game.board[flagNode] as Piece
        board[flagNode] = { ...piece, type: 'flag' }
        remaining.flag = (remaining.flag ?? 0) - 1
        removePending(flagNode)
      }
    }

    // 地雷的合法落点最受限制，先于普通棋种分配；
    // 可选棋种越少、越靠近候选军旗的暗子，越可能是地雷。
    while ((remaining.mine ?? 0) > 0) {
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
