import { nodesById } from './board.ts'
import { resolveCombat } from './engine.ts'
import { roadNeighbors } from './moves.ts'
import { teamOf } from './pieces.ts'
import type { Board, Move, PieceType, Seat, Team } from './types.ts'

// 棋子静态价值：军旗不计入子力，胜负由夺旗单独判定
export const PIECE_VALUE: Record<PieceType, number> = {
  flag: 0,
  commander: 90,
  armyCommander: 70,
  divisionCommander: 50,
  brigadeCommander: 38,
  regimentCommander: 28,
  battalionCommander: 20,
  companyCommander: 14,
  platoonCommander: 9,
  engineer: 10,
  mine: 22,
  bomb: 35,
}

// 静态局面评估：队伍子力 + 行营控制 + 司令存活 + 军旗守卫
export const materialEval = (board: Board, seat: Seat): number => {
  const team = teamOf(seat)
  const enemyTeam: Team = team === 0 ? 1 : 0
  let score = 0
  const commanderAlive: Record<Team, boolean> = { 0: false, 1: false }
  const ownFlags: string[] = []
  for (const [nodeId, piece] of Object.entries(board)) {
    if (!piece) continue
    const ownerTeam = teamOf(piece.owner)
    const sign = ownerTeam === team ? 1 : -1
    score += sign * PIECE_VALUE[piece.type]
    if (nodesById[nodeId]?.kind === 'camp') score += sign * 4
    if (piece.type === 'commander') commanderAlive[ownerTeam] = true
    if (piece.type === 'flag' && ownerTeam === team) ownFlags.push(nodeId)
  }
  // 司令阵亡是重大损失，敌方司令阵亡是重大收获
  if (!commanderAlive[team]) score -= 12
  if (!commanderAlive[enemyTeam]) score += 12
  // 军旗守卫：敌军逼近己方军旗扣分，己方棋子拱卫军旗加分
  for (const flagNode of ownFlags) {
    for (const neighbor of roadNeighbors(flagNode)) {
      const guard = board[neighbor]
      if (!guard) continue
      if (teamOf(guard.owner) !== team) score -= 40
      else if (guard.type !== 'flag') score += 2.5
    }
  }
  return score
}

// 快速单步评估：用于 MCTS 推演策略与威胁排序，不做深算
export const quickMoveScore = (board: Board, move: Move, rng: () => number): number => {
  const attacker = board[move.from]
  if (!attacker) return 0
  const defender = board[move.to]
  const nodeKind = nodesById[move.to]?.kind
  if (!defender) {
    let score = 0
    if (nodeKind === 'camp') score += 3
    if (nodeKind === 'center') score += 0.4
    return score + rng() * 0.6
  }
  const result = resolveCombat(attacker, defender)
  const aV = PIECE_VALUE[attacker.type]
  const dV = PIECE_VALUE[defender.type]
  switch (result.outcome) {
    case 'flagCaptured':
      return 10_000
    case 'attackerWins': {
      // 工兵拆雷本身就有战略价值，额外加分
      const mineBonus = defender?.type === 'mine' ? 10 : 0
      return dV - aV * 0.25 + mineBonus + rng() * 0.5
    }
    case 'bothDie': {
      // 炸弹炸军旗同归于尽，但军旗方全军覆没，属于直接获胜
      if (defender?.type === 'flag') return 10_000
      // 炸弹换子：按目标价值净赚/净亏计算，优先炸司令、军长、师长
      if (attacker.type === 'bomb') {
        const targetValue = dV
        const highValueBonus = targetValue >= 50 ? 15 : targetValue <= 20 ? -8 : 0
        return targetValue - PIECE_VALUE.bomb + highValueBonus + rng() * 0.5
      }
      // 对方是炸弹：小子换炸弹赚，大子换炸弹亏
      return dV - aV * 0.55 + rng() * 0.5
    }
    case 'defenderWins':
      return -aV * 0.85 + rng() * 0.5
    case 'move':
      break
  }
  return rng() * 0.5
}
