import { nodesById, railNodeIds, roadAdjacency } from './board.ts'
import { isEndgame } from './aiEndgame.ts'
import type { GameState, Move, Seat } from './types.ts'

// 开局库作用范围：总步数前 24 步（约每家 6 步）
export const OPENING_PLIES = 24

const forwardDelta = (fromRow: number, toRow: number): number =>
  Math.max(-1, Math.min(1, toRow - fromRow))

/**
 * 规则型开局库：根据棋子类型、行营 / 中央 / 铁路、前后场移动和军旗保护，
 * 给非吃子着法增加一个较小的开局偏好分。加分不会覆盖战术搜索。
 */
export const openingBonus = (game: GameState, seat: Seat, move: Move): number => {
  if (game.moveCount >= OPENING_PLIES) return 0
  // 残局不参与开局偏好
  if (isEndgame(game)) return 0
  // 吃子交给战术评估处理，开局库不干预
  if (game.board[move.to]) return 0

  const attacker = game.board[move.from]
  const from = nodesById[move.from]
  const to = nodesById[move.to]
  if (!attacker || attacker.owner !== seat || !from || !to) return 0

  let bonus = 0
  const type = attacker.type
  const fromHome = from.seat === seat
  const toHome = to.seat === seat

  // 保护己方军旗：开局阶段不要轻易把守卫棋子调离军旗邻位
  const flagNodes = Object.entries(game.board)
    .filter(([, piece]) => piece?.owner === seat && piece.type === 'flag')
    .map(([nodeId]) => nodeId)
  const guardsFlag = flagNodes.some((nodeId) => roadAdjacency[nodeId]?.includes(move.from))
  const staysNearFlag = flagNodes.some((nodeId) => roadAdjacency[nodeId]?.includes(move.to))
  if (guardsFlag && !staysNearFlag) bonus -= 1.2

  // 行营和中央是开局阶段的优质落点
  if (to.kind === 'camp') bonus += 1.8
  if (to.kind === 'center') bonus += 0.8

  // 铁路机动力：工兵收益最大，司令次之
  if (railNodeIds.has(move.to)) {
    if (type === 'engineer') bonus += 2.2
    else if (type === 'commander') bonus += 0.8
    else bonus += 0.5
  }
  if (type === 'engineer' && fromHome && from.r <= 1 && railNodeIds.has(move.to)) {
    bonus += 1.2
  }

  // 同一家阵地内的前后场移动：鼓励向前场发展，避免开局回撤
  if (fromHome && toHome) {
    const delta = forwardDelta(from.r, to.r)
    bonus += delta * 0.6
    if (from.r <= 1 && to.r >= 4) bonus += 0.6
  }

  if (type === 'commander') {
    if (to.kind === 'camp') bonus += 0.6
    if (to.kind === 'center') bonus += 0.8
  }

  // 炸弹开局不宜过早暴露
  if (type === 'bomb' && game.moveCount < 8 && fromHome && from.r <= 2) {
    bonus -= 0.8
  }

  // 避免同一枚棋子连续来回移动
  if (game.record?.pieceId === attacker.id) bonus -= 0.6

  return Math.max(-3, Math.min(4, bonus))
}
