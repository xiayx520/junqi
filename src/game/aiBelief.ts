import { nodesById } from './board.ts'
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
        const defenderRank = PIECE_DEFS[record.capturedType].rank
        const current = allowed.get(attackerNode) ?? []
        const filtered = current.filter((type) => PIECE_DEFS[type].rank > defenderRank)
        if (filtered.length) allowed.set(attackerNode, filtered)
      }
    }

    // 军旗落点同步过滤为当前允许棋种
    const finalFlagNodes = flagNodes.filter((nodeId) =>
      (allowed.get(nodeId) ?? []).includes('flag'),
    )
    seats.set(owner, { nodes: nodeIds, counts, allowed, flagNodes: finalFlagNodes })
  })

  return { hidden, seats }
}

const pickWeighted = (types: PieceType[], counts: TypeCounts, rng: () => number): PieceType => {
  let total = 0
  for (const type of types) total += counts[type] ?? 0
  if (total <= 0) return types[Math.floor(rng() * types.length)] ?? 'engineer'
  let roll = rng() * total
  for (const type of types) {
    roll -= counts[type] ?? 0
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

    // 先把军旗放到信念允许的大本营，避免把前沿暗子误判为军旗
    if ((remaining.flag ?? 0) > 0 && seatBelief.flagNodes.length > 0) {
      const index = Math.floor(rng() * seatBelief.flagNodes.length)
      const flagNode = seatBelief.flagNodes[index]
      const piece = game.board[flagNode] as Piece
      board[flagNode] = { ...piece, type: 'flag' }
      remaining.flag = (remaining.flag ?? 0) - 1
      pending.splice(pending.indexOf(flagNode), 1)
    }

    for (let i = pending.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1))
      ;[pending[i], pending[j]] = [pending[j], pending[i]]
    }

    for (const nodeId of pending) {
      const allowed = seatBelief.allowed.get(nodeId) ?? []
      const candidates = allowed.filter((type) => (remaining[type] ?? 0) > 0)
      const pool = candidates.length
        ? candidates
        : PIECE_ORDER.filter((type) => (remaining[type] ?? 0) > 0)
      const type = pickWeighted(pool.length ? pool : PIECE_ORDER, remaining, rng)
      remaining[type] = (remaining[type] ?? 0) - 1
      const piece = game.board[nodeId] as Piece
      board[nodeId] = { ...piece, type }
    }
  })
  return board
}
