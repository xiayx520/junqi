import {
  nodesById,
  railEdgeById,
  railIncidence,
  railNodeIds,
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

// 粒子的对数似然：走子能力、铁路机动、炸弹移动次数与关键棋子的位置先验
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
        log += 0.8
      }
      const node = nodesById[nodeId]
      if (piece.type === 'engineer') {
        log += Math.min(1.2, (observed?.railMoves ?? 0) * 0.25)
        if (railNodeIds.has(nodeId)) log += 0.2
      }
      if (piece.type === 'bomb') {
        log -= Math.min(2.4, moves * 0.55)
        if (node.r >= 4) log -= 1.2
      }
      if (piece.type === 'commander' || piece.type === 'armyCommander') {
        if (node.r === 5) log -= 2.5
        else if (node.r <= 1) log -= 0.6
      }
      if (piece.type === 'divisionCommander' && node.r === 5) log -= 1.8
      if (
        (piece.type === 'companyCommander' || piece.type === 'platoonCommander') &&
        node.r <= 1
      ) {
        log -= 0.4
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
