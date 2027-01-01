import { hqNodeIds, nodesById, railIncidence, railNodeIds, roadAdjacency } from './board.ts'
import { resolveCombat } from './engine.ts'
import { getLegalMoves, roadNeighbors } from './moves.ts'
import { teamOf } from './pieces.ts'
import { DEFAULT_AI_TUNING, type AiTuning } from './aiTuning.ts'
import type { Board, GameState, Move, Piece, PieceType, Seat, Team } from './types.ts'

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
  hidden: 0,
}

// 司令阵亡会让军旗亮出，除子力损失外还有额外的战略代价
const COMMANDER_DEATH_VALUE = 24
// 进攻 / 防守压力梯度：覆盖更远的距离，给搜索明确的推进方向
const ATTACK_PRESSURE_RANGE = 5
const ATTACK_PRESSURE_WEIGHT = 1.0
const DEFENSE_PRESSURE_RANGE = 4
const DEFENSE_PRESSURE_WEIGHT = 1.25
// 真实一步 / 两步夺旗威胁的奖惩远高于普通压力，但不再惩罚不可移动的邻旗棋子
const IMMEDIATE_FLAG_ATTACK = 55
const IMMEDIATE_FLAG_THREAT = 105
const TWO_STEP_FLAG_ATTACK = 12
const TWO_STEP_FLAG_THREAT = 22
const ATTACK_COORDINATION_BONUS = 10
// 行营基础位置价值：只表示安全格的小幅收益，不再按棋子价值放大；
// 大子长期占营会损失进攻节奏，给予轻微机会成本避免进营后不再出动。
const CAMP_BASE_VALUE = 0.8
const BIG_CAMP_PENALTY = -3.5
const ENGINEER_MINE_DISTANCE_RANGE = 8
const ENGINEER_MINE_REACH_WEIGHT = 0.55
const BACK_ROW_MOVER_THRESHOLD = 2
const BACK_ROW_CROWD_PENALTY = 0.65
const BLOCKED_PIECE_BASE = 0.8
const BLOCKED_PIECE_VALUE_SCALE = 0.012
const BOMB_BIG_COORDINATION_BONUS = 2.2
const PROTECTED_PIECE_VALUE = 28
const PROTECTED_PIECE_BONUS = 0.8

// 通用地图最短路缓存，用于工兵到敌方地雷等位置关系评估
const allNodeDistances = new Map<string, Map<string, number>>()
const nodeDistancesFrom = (start: string): Map<string, number> => {
  const cached = allNodeDistances.get(start)
  if (cached) return cached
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
  allNodeDistances.set(start, distances)
  return distances
}

export const boardDistance = (from: string, to: string): number =>
  nodeDistancesFrom(from).get(to) ?? Number.POSITIVE_INFINITY

// 守旗棋子价值：按类型区分，地雷价值随敌方剩余工兵动态变化
export const flagGuardValue = (type: PieceType, enemyEngineers: number): number => {
  if (type === 'mine') return enemyEngineers > 0 ? 5.5 : 13
  if (type === 'bomb') return 4.5 + (enemyEngineers > 0 ? 1.5 : 0)
  const base = 1.8 + PIECE_VALUE[type] * 0.035
  if (type === 'engineer') return base + (enemyEngineers > 0 ? 0.8 : 0)
  return base
}

const isBigType = (type: PieceType): boolean =>
  type === 'commander' || type === 'armyCommander' || type === 'divisionCommander'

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

const NO_ELIMINATED: Record<Seat, boolean> = { 0: false, 1: false, 2: false, 3: false }

// 一步夺旗只在棋子真实位于大本营公路邻位且可移动时成立
const canCaptureFlagNext = (board: Board, nodeId: string, flagNode: string): boolean => {
  if (!roadAdjacency[flagNode]?.includes(nodeId)) return false
  const piece = board[nodeId]
  if (!piece || piece.type === 'flag' || piece.type === 'mine') return false
  if (nodesById[nodeId]?.kind === 'hq') return false
  return true
}

// 两步威胁：从静态距离 2 的位置实际能走到军旗或其邻位，排除被阻挡的路线
const canReachFlagInTwo = (
  movesState: GameState,
  nodeId: string,
  flagNode: string,
): boolean => {
  const moves = getLegalMoves(movesState, nodeId)
  for (const move of moves) {
    if (move.to === flagNode || roadAdjacency[flagNode]?.includes(move.to)) return true
  }
  return false
}

// 静态局面评估：队伍子力 + 价值加权行营 + 司令存活 + 动态守旗 / 进攻目标 + 小权重位置项
export const materialEval = (
  board: Board,
  seat: Seat,
  teams?: Record<Seat, Team>,
  tuning?: Partial<AiTuning>,
): number => {
  const team = teams?.[seat] ?? teamOf(seat)
  const teamOfOwner = (owner: Seat) => teams?.[owner] ?? teamOf(owner)
  const enemyTeam: Team = team === 0 ? 1 : 0
  const campValueWeight = tuning?.campValueWeight ?? DEFAULT_AI_TUNING.campValueWeight
  const flagDefenseWeight = tuning?.flagDefenseWeight ?? DEFAULT_AI_TUNING.flagDefenseWeight
  const attackObjectiveWeight =
    tuning?.attackObjectiveWeight ?? DEFAULT_AI_TUNING.attackObjectiveWeight
  const positionWeight = tuning?.positionWeight ?? DEFAULT_AI_TUNING.positionWeight
  let score = 0
  const commanderAlive: Record<Team, boolean> = { 0: false, 1: false }
  const ownFlags: string[] = []
  const enemyFlags: string[] = []
  const ownMovers: string[] = []
  const enemyMovers: string[] = []
  const owned: [Array<{ nodeId: string; piece: Piece }>, Array<{ nodeId: string; piece: Piece }>] =
    [[], []]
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
    owned[ownerTeam].push({ nodeId, piece })
    const node = nodesById[nodeId]
    if (node?.kind === 'camp') {
      const campValue = isBigType(piece.type) ? BIG_CAMP_PENALTY : CAMP_BASE_VALUE
      score += sign * campValue * campValueWeight
    }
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
    else if (isBigType(piece.type)) {
      bucket.high += 1
    }
    if (piece.type === 'commander') commanderAlive[ownerTeam] = true
    if (piece.type === 'flag') {
      if (ownerTeam === team) ownFlags.push(nodeId)
      else enemyFlags.push(nodeId)
    } else if (piece.type !== 'mine' && node?.kind !== 'hq') {
      // 大本营里的棋子无法再移动，不算机动兵力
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

  const movesState = { board, teams, eliminated: NO_ELIMINATED } as GameState

  // 己方进攻：向敌方军旗持续推进、形成多人协同、制造真实夺旗威胁
  for (const flagNode of enemyFlags) {
    let nearAttackers = 0
    for (const nodeId of ownMovers) {
      const distance = distanceToFlag(flagNode, nodeId)
      if (!Number.isFinite(distance)) continue
      if (distance <= ATTACK_PRESSURE_RANGE) {
        score +=
          (ATTACK_PRESSURE_RANGE + 1 - distance) *
          ATTACK_PRESSURE_WEIGHT *
          attackObjectiveWeight
      }
      if (distance <= 3) nearAttackers += 1
      if (distance === 2 && canReachFlagInTwo(movesState, nodeId, flagNode)) {
        score += TWO_STEP_FLAG_ATTACK * attackObjectiveWeight
      }
    }
    let adjacentAttackers = 0
    for (const neighbor of roadNeighbors(flagNode)) {
      const piece = board[neighbor]
      if (!piece || teamOfOwner(piece.owner) !== team) continue
      if (canCaptureFlagNext(board, neighbor, flagNode)) adjacentAttackers += 1
    }
    score +=
      Math.min(2, adjacentAttackers) * IMMEDIATE_FLAG_ATTACK * attackObjectiveWeight
    if (nearAttackers >= 2) score += ATTACK_COORDINATION_BONUS * attackObjectiveWeight
    if (nearAttackers >= 3) {
      score += ATTACK_COORDINATION_BONUS * 0.6 * attackObjectiveWeight
    }
  }

  // 己方防守：只对真实可移动的敌子施压，邻旗不可动棋子不再触发固定重罚
  for (const flagNode of ownFlags) {
    for (const nodeId of enemyMovers) {
      const distance = distanceToFlag(flagNode, nodeId)
      if (!Number.isFinite(distance)) continue
      if (distance <= DEFENSE_PRESSURE_RANGE) {
        score -=
          (DEFENSE_PRESSURE_RANGE + 1 - distance) *
          DEFENSE_PRESSURE_WEIGHT *
          flagDefenseWeight
      }
      if (distance === 2 && canReachFlagInTwo(movesState, nodeId, flagNode)) {
        score -= TWO_STEP_FLAG_THREAT * flagDefenseWeight
      }
    }
    let adjacentThreats = 0
    for (const neighbor of roadNeighbors(flagNode)) {
      const guard = board[neighbor]
      if (!guard) continue
      if (teamOfOwner(guard.owner) !== team) {
        if (canCaptureFlagNext(board, neighbor, flagNode)) adjacentThreats += 1
      } else if (guard.type !== 'flag') {
        // 守旗棋子价值按类型区分，地雷价值随敌方剩余工兵动态变化
        score +=
          flagGuardValue(guard.type, buckets[enemyTeam].engineer) * flagDefenseWeight
      }
    }
    if (adjacentThreats > 0) {
      score -= IMMEDIATE_FLAG_THREAT * flagDefenseWeight
      if (adjacentThreats > 1) score -= 45 * flagDefenseWeight
    }
  }

  // 小权重位置项：按队伍成对计算，保持双方评估严格对称
  if (positionWeight !== 0) {
    for (const ownerTeam of [0, 1] as const) {
      const opposingTeam: Team = ownerTeam === 0 ? 1 : 0
      const sign = ownerTeam === team ? 1 : -1
      const ownItems = owned[ownerTeam]
      const enemyItems = owned[opposingTeam]

      // 工兵到敌方剩余地雷的可达性：距离越近越有价值
      const enemyMines = enemyItems.filter((item) => item.piece.type === 'mine')
      let mineReach = 0
      if (enemyMines.length > 0) {
        for (const { nodeId, piece } of ownItems) {
          if (piece.type !== 'engineer') continue
          let nearest = Number.POSITIVE_INFINITY
          for (const mine of enemyMines) {
            const distance = boardDistance(nodeId, mine.nodeId)
            if (distance < nearest) nearest = distance
          }
          if (!Number.isFinite(nearest)) continue
          mineReach += Math.min(
            3.2,
            Math.max(0, ENGINEER_MINE_DISTANCE_RANGE - nearest) * ENGINEER_MINE_REACH_WEIGHT,
          )
        }
        mineReach = Math.min(7, mineReach)
      }

      // 后排拥挤：己方后排机动兵力过多时施加小惩罚
      const backMovers = ownItems.filter(({ nodeId, piece }) => {
        const node = nodesById[nodeId]
        if (!node || node.seat !== piece.owner || node.r > 1 || node.kind === 'hq') return false
        return piece.type !== 'flag' && piece.type !== 'mine'
      })
      const crowding =
        Math.max(0, backMovers.length - BACK_ROW_MOVER_THRESHOLD) * BACK_ROW_CROWD_PENALTY

      // 被堵：道路和铁路邻点都被己方占满的棋子难以机动
      let blocked = 0
      for (const { nodeId, piece } of ownItems) {
        if (piece.type === 'flag' || piece.type === 'mine') continue
        const node = nodesById[nodeId]
        if (!node || node.kind === 'hq') continue
        let hasNeighbor = false
        let surrounded = true
        const roads = roadAdjacency[nodeId]
        if (roads) {
          for (let index = 0; index < roads.length; index += 1) {
            const neighbor = roads[index]
            if (neighbor === nodeId) continue
            hasNeighbor = true
            const occupant = board[neighbor]
            if (!occupant || teamOfOwner(occupant.owner) !== ownerTeam) {
              surrounded = false
              break
            }
          }
        }
        if (surrounded) {
          const rails = railIncidence[nodeId]
          if (rails) {
            for (let index = 0; index < rails.length; index += 1) {
              const neighbor = rails[index].to
              if (neighbor === nodeId) continue
              hasNeighbor = true
              const occupant = board[neighbor]
              if (!occupant || teamOfOwner(occupant.owner) !== ownerTeam) {
                surrounded = false
                break
              }
            }
          }
        }
        if (hasNeighbor && surrounded) {
          blocked += BLOCKED_PIECE_BASE + PIECE_VALUE[piece.type] * BLOCKED_PIECE_VALUE_SCALE
        }
      }
      blocked = Math.min(4.5, blocked)

      // 炸弹与大子协同：己方炸弹贴近己方大子时形成保护 / 换子威慑
      const ownBigs = ownItems.filter((item) => isBigType(item.piece.type))
      let coordination = 0
      if (ownBigs.length > 0) {
        for (const { nodeId, piece } of ownItems) {
          if (piece.type !== 'bomb') continue
          if (ownBigs.some((big) => roadAdjacency[nodeId]?.includes(big.nodeId))) {
            coordination += BOMB_BIG_COORDINATION_BONUS
          }
        }
        coordination = Math.min(4.5, coordination)
      }

      // 己方受保护关系：有价值棋子旁边有己方 / 队友棋子时小幅加分
      let protectedCount = 0
      for (const { nodeId, piece } of ownItems) {
        if (piece.type === 'flag' || piece.type === 'mine') continue
        if (PIECE_VALUE[piece.type] < PROTECTED_PIECE_VALUE) continue
        const hasFriendlyNeighbor = (roadAdjacency[nodeId] ?? []).some((neighbor) => {
          const occupant = board[neighbor]
          return Boolean(occupant && teamOfOwner(occupant.owner) === ownerTeam)
        })
        if (hasFriendlyNeighbor) protectedCount += 1
      }
      const protection = Math.min(4.5, protectedCount * PROTECTED_PIECE_BONUS)

      const positional = mineReach + coordination + protection - crowding - blocked
      score += sign * positional * positionWeight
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
