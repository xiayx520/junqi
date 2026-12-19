import { hqNodeIds, nodesById, railIncidence, railNodeIds, roadAdjacency } from './board.ts'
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

// 司令阵亡会让军旗亮出，除子力损失外还有额外的战略代价
const COMMANDER_DEATH_VALUE = 24
const FLAG_PRESSURE_RANGE = 3
const FLAG_PRESSURE_WEIGHT = 2.5
// 敌方棋子已到军旗邻位、下一步可直接夺旗时的额外警示惩罚
const IMMEDIATE_FLAG_THREAT = 45
const IMMEDIATE_FLAG_ATTACK = 28

// 预先计算从每个大本营到全盘的近似最短距离，用于军旗压力和夺旗路径评估
const flagDistances = new Map<string, Map<string, number>>()
for (const start of hqNodeIds) {
  const distances = new Map<string, number>([[start, 0]])
  const queue: string[] = [start]
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index]
    const distance = distances.get(current) ?? 0
    const neighbors = new Set<string>()
    ;(roadAdjacency[current] ?? []).forEach((nodeId) => neighbors.add(nodeId))
    ;(railIncidence[current] ?? []).forEach((incidence) => neighbors.add(incidence.to))
    neighbors.forEach((nodeId) => {
      if (distances.has(nodeId)) return
      distances.set(nodeId, distance + 1)
      queue.push(nodeId)
    })
  }
  flagDistances.set(start, distances)
}

export const distanceToFlag = (flagNode: string, nodeId: string): number =>
  flagDistances.get(flagNode)?.get(nodeId) ?? Number.POSITIVE_INFINITY

// 静态局面评估：队伍子力 + 行营控制 + 司令存活 + 军旗守卫
export const materialEval = (board: Board, seat: Seat, teams?: Record<Seat, Team>): number => {
  const team = teams?.[seat] ?? teamOf(seat)
  const teamOfOwner = (owner: Seat) => teams?.[owner] ?? teamOf(owner)
  const enemyTeam: Team = team === 0 ? 1 : 0
  let score = 0
  const commanderAlive: Record<Team, boolean> = { 0: false, 1: false }
  const ownFlags: string[] = []
  const enemyFlags: string[] = []
  const ownMovers: string[] = []
  const enemyMovers: string[] = []
  const buckets: Array<{ engineer: number; bomb: number; mine: number; high: number }> = [
    { engineer: 0, bomb: 0, mine: 0, high: 0 },
    { engineer: 0, bomb: 0, mine: 0, high: 0 },
  ]
  for (const nodeId in board) {
    const piece = board[nodeId]
    if (!piece) continue
    const ownerTeam = teamOfOwner(piece.owner)
    const sign = ownerTeam === team ? 1 : -1
    score += sign * PIECE_VALUE[piece.type]
    const node = nodesById[nodeId]
    if (node?.kind === 'camp') score += sign * 4
    if (node?.kind === 'center') score += sign * 0.8
    if (railNodeIds.has(nodeId)) {
      score += sign * (piece.type === 'engineer' || piece.type === 'commander' ? 2.5 : 1)
      if (piece.type === 'engineer') {
        score += sign * Math.min(3, railIncidence[nodeId]?.length ?? 0) * 0.4
      }
    }
    const bucket = buckets[ownerTeam]
    if (piece.type === 'engineer') bucket.engineer += 1
    else if (piece.type === 'bomb') bucket.bomb += 1
    else if (piece.type === 'mine') bucket.mine += 1
    else if (
      piece.type === 'commander' ||
      piece.type === 'armyCommander' ||
      piece.type === 'divisionCommander'
    ) {
      bucket.high += 1
    }
    if (piece.type === 'commander') commanderAlive[ownerTeam] = true
    if (piece.type === 'flag') {
      if (ownerTeam === team) ownFlags.push(nodeId)
      else enemyFlags.push(nodeId)
    } else if (piece.type !== 'mine') {
      if (ownerTeam === team) ownMovers.push(nodeId)
      else enemyMovers.push(nodeId)
    }
  }
  // 阶段动态子力：工兵在地雷尚存时更重要；炸弹在敌方大子尚存时更有威慑
  for (const ownerTeam of [0, 1] as const) {
    const enemy = ownerTeam === 0 ? 1 : 0
    const sign = ownerTeam === team ? 1 : -1
    const bucket = buckets[ownerTeam]
    const enemyMines = buckets[enemy].mine
    const engineerAdj = enemyMines > 0 ? Math.min(3, enemyMines) * 2 : -4
    const enemyHigh = buckets[enemy].high
    const bombAdj = Math.min(3, enemyHigh) * 2 + (enemyHigh === 0 ? -8 : 0)
    score += sign * (bucket.engineer * engineerAdj + bucket.bomb * bombAdj)
  }
  // 司令阵亡是重大损失，敌方司令阵亡是重大收获；同时军旗会亮出
  if (!commanderAlive[team]) score -= COMMANDER_DEATH_VALUE
  if (!commanderAlive[enemyTeam]) score += COMMANDER_DEATH_VALUE
  // 军旗守卫：敌军逼近己方军旗扣分，己方棋子拱卫军旗加分
  for (const flagNode of ownFlags) {
    for (const neighbor of roadNeighbors(flagNode)) {
      const guard = board[neighbor]
      if (!guard) continue
      if (teamOfOwner(guard.owner) !== team) score -= 40
      else if (guard.type !== 'flag') score += 2.5
    }
  }
  // 军旗压力：敌方离己方军旗越近越危险；己方离敌方军旗越近越有夺旗机会
  for (const flagNode of ownFlags) {
    for (const nodeId of enemyMovers) {
      const distance = distanceToFlag(flagNode, nodeId)
      if (distance <= FLAG_PRESSURE_RANGE) {
        score -= (FLAG_PRESSURE_RANGE + 1 - distance) * FLAG_PRESSURE_WEIGHT
        if (distance === 1) score -= IMMEDIATE_FLAG_THREAT
      }
    }
  }
  for (const flagNode of enemyFlags) {
    for (const nodeId of ownMovers) {
      const distance = distanceToFlag(flagNode, nodeId)
      if (distance <= FLAG_PRESSURE_RANGE) {
        score += (FLAG_PRESSURE_RANGE + 1 - distance) * FLAG_PRESSURE_WEIGHT
        if (distance === 1) score += 4 + IMMEDIATE_FLAG_ATTACK
      }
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
