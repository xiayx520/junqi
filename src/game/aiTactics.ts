import { nodesById, roadAdjacency } from './board.ts'
import { PIECE_VALUE } from './aiEval.ts'
import { teamOf } from './pieces.ts'
import type { BeliefModel } from './aiBelief.ts'
import type { GameState, Move, Seat } from './types.ts'

export interface TargetEstimate {
  value: number
  mineProbability: number
  known: boolean
  flagGuard: boolean
}

// 估算暗子目标的期望价值与地雷概率；可见目标直接使用真实棋种
export const estimateTarget = (
  game: GameState,
  move: Move,
  belief: BeliefModel,
): TargetEstimate | null => {
  const target = game.board[move.to]
  if (!target) return null
  const seatBelief = belief.seats.get(target.owner)
  const allowed = seatBelief?.allowed.get(move.to)
  if (seatBelief) {
    // 暗子只使用信念允许的棋种与剩余数量，不读取真实棋种
    const types = allowed && allowed.length > 0 ? allowed : Object.keys(seatBelief.counts)
    let weighted = 0
    let weight = 0
    let mineWeight = 0
    for (const type of types) {
      const count = seatBelief.counts[type as keyof typeof seatBelief.counts] ?? 0
      if (count <= 0) continue
      weighted += PIECE_VALUE[type as keyof typeof PIECE_VALUE] * count
      weight += count
      if (type === 'mine') mineWeight += count
    }
    if (weight > 0) {
      const flagGuard = seatBelief.flagNodes.some((nodeId) =>
        roadAdjacency[nodeId]?.includes(move.to),
      )
      return {
        value: weighted / weight,
        mineProbability: mineWeight / weight,
        known: false,
        flagGuard,
      }
    }
  }
  return {
    value: PIECE_VALUE[target.type],
    mineProbability: target.type === 'mine' ? 1 : 0,
    known: true,
    flagGuard: false,
  }
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

/**
 * 工兵排雷与炸弹换子的战术偏好：
 * - 工兵优先攻击地雷概率高的后排暗子，尤其是可能在护卫军旗的地雷；
 * - 炸弹优先攻击已知的大棋，避免换小棋或换地雷；
 * - 非工兵攻击高概率地雷时会扣分，减少盲目送子。
 */
export const tacticalBonus = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
): number => {
  const attacker = game.board[move.from]
  if (!attacker || attacker.owner !== seat) return 0
  const target = game.board[move.to]
  const team = game.teams?.[seat] ?? teamOf(seat)
  const teamOfOwner = (owner: Seat) => game.teams?.[owner] ?? teamOf(owner)
  const hiddenNodes = new Set<string>()
  belief.hidden.forEach((nodeIds) => nodeIds.forEach((nodeId) => hiddenNodes.add(nodeId)))
  let ownEngineers = 0
  let ownBombs = 0
  let enemyMines = 0
  Object.entries(game.board).forEach(([nodeId, piece]) => {
    if (!piece) return
    const own = teamOfOwner(piece.owner) === team
    if (own && piece.type === 'engineer') ownEngineers += 1
    if (own && piece.type === 'bomb') ownBombs += 1
    if (!own && piece.type === 'mine' && !hiddenNodes.has(nodeId)) enemyMines += 1
  })
  belief.seats.forEach((seatBelief, owner) => {
    if (teamOfOwner(owner) !== team) enemyMines += seatBelief.counts.mine ?? 0
  })
  if (!target) {
    // 炸弹提前移动到已知大棋附近，为下一回合换子做准备
    if (attacker.type !== 'bomb') return 0
    const adjacentBig = roadAdjacency[move.to]?.some((nodeId) => {
      if (hiddenNodes.has(nodeId)) return false
      const piece = game.board[nodeId]
      return piece && teamOfOwner(piece.owner) !== team && PIECE_VALUE[piece.type] >= 50
    })
    return adjacentBig ? 5 : 0
  }
  if (teamOfOwner(target.owner) === team) return 0

  const estimate = estimateTarget(game, move, belief)
  if (!estimate) return 0
  // 可见军旗直接视为最高优先级，炸弹与军旗同归于尽也能让对方全军覆没
  if (estimate.known && target.type === 'flag') return 100

  if (attacker.type === 'engineer') {
    const mineProbability = estimate.mineProbability
    let bonus = mineProbability * 26
    const row = nodesById[move.to]?.r
    if (row !== undefined && row <= 1) bonus += 2
    if (estimate.flagGuard) bonus += mineProbability * 14 + 2
    if (estimate.known) {
      // 已知是普通子或大子时，工兵主动攻击基本是送子
      if (estimate.value < 20) bonus -= 8
      else if (estimate.value >= 50) bonus -= 10
    } else {
      bonus -= (1 - mineProbability) * 5
      // 只剩一名工兵且敌方还有地雷时，不轻易拿最后工兵赌低概率目标
      if (ownEngineers <= 1 && enemyMines > 0 && mineProbability < 0.35) bonus -= 10
    }
    return clamp(bonus, -18, 34)
  }

  if (attacker.type === 'bomb') {
    const expected = estimate.value
    let bonus = 0
    if (expected >= 50) bonus += 18 + (expected - 50) * 0.3
    else if (expected >= 38) bonus += 8
    else if (expected <= 20) bonus -= 12
    if (estimate.known && estimate.value < 30) bonus -= 10
    if (!estimate.known) bonus -= estimate.mineProbability * 16
    // 只剩最后一颗炸弹时，避免继续换小棋或地雷
    if (ownBombs <= 1 && expected < 38) bonus -= 6
    return clamp(bonus, -22, 32)
  }

  // 非工兵攻击高概率地雷会亏损，按攻击者价值扣分
  if (!estimate.known && estimate.mineProbability > 0.2) {
    const risk = ownEngineers === 0 && enemyMines > 0 ? 0.7 : 0.5
    return clamp(-estimate.mineProbability * PIECE_VALUE[attacker.type] * risk, -22, 8)
  }
  return 0
}
