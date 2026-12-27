import { nodesById, railNodeIds, roadAdjacency } from './board.ts'
import { isEndgame } from './aiEndgame.ts'
import { distanceToFlag } from './aiEval.ts'
import {
  engineerTargetApproachBonus,
  estimateTarget,
  shouldAttackHighBomb,
  type TargetEstimate,
} from './aiTactics.ts'
import type { BeliefModel } from './aiBelief.ts'
import { teamOf } from './pieces.ts'
import { resolveTuning, type AiTuning, type KnowledgeCategory, type KnowledgeRuleMeta } from './aiTuning.ts'
import type { BoardNode, GameState, Move, Piece, Seat, Team } from './types.ts'

export interface EndgameKnowledgeContext {
  game: GameState
  seat: Seat
  move: Move
  attacker: Piece
  from: BoardNode | undefined
  to: BoardNode | undefined
  team: Team
  ownEngineers: number
  ownBombs: number
  ownFlagNodes: string[]
  enemyFlagNodes: string[]
  enemyMinesRemaining: number
  enemyRemaining: number
  enemyNearOwnFlag: boolean
  targetIsEnemy: boolean
  estimate: TargetEstimate | null
  belief: BeliefModel
}

export interface EndgameKnowledgeRule extends KnowledgeRuleMeta {
  phase: 'endgame'
  bonus: (context: EndgameKnowledgeContext) => number
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

const minDistance = (flagNodes: string[], nodeId: string): number => {
  let distance = Number.POSITIVE_INFINITY
  for (const flagNode of flagNodes) {
    distance = Math.min(distance, distanceToFlag(flagNode, nodeId))
  }
  return distance
}

const ENDGAME_CATEGORY_CAPS: Record<KnowledgeCategory, number> = {
  attack: 4,
  defense: 4,
  mobility: 2,
  coordination: 2,
  tempo: 2,
  conversion: 3,
}

// 残局知识库：只使用己方棋子、公开位置与暗子信念，不读取暗子真实棋种
export const ENDGAME_KNOWLEDGE_RULES: EndgameKnowledgeRule[] = [
  {
    id: 'engineerMineHunt',
    description: '残局工兵优先拆除高概率地雷，尤其是军旗附近的地雷；高疑似炸弹可主动引爆',
    category: 'conversion',
    phase: 'endgame',
    weight: 1,
    bonus: ({ game, move, attacker, targetIsEnemy, estimate, belief }) => {
      if (attacker.type !== 'engineer' || !targetIsEnemy || !estimate) return 0
      const targetOwner = game.board[move.to]?.owner
      const highBomb =
        targetOwner !== undefined &&
        shouldAttackHighBomb(game, move, belief, targetOwner, estimate.bombProbability)
      let value = estimate.mineProbability * 12
      if (highBomb) {
        value += estimate.bombProbability * 7
      } else {
        value -= estimate.bombProbability * 10
      }
      if (estimate.flagGuard) value += estimate.mineProbability * 8 + (estimate.mineProbability > 0.2 ? 1.5 : 0)
      return value
    },
  },
  {
    id: 'lastEngineerPreserve',
    description: '只剩最后一名工兵且敌方仍有地雷时，避免无谓离开铁路或行营',
    category: 'defense',
    phase: 'endgame',
    weight: 1,
    bonus: ({ game, seat, attacker, belief, ownEngineers, enemyMinesRemaining, targetIsEnemy, to, move }) => {
      if (
        attacker.type !== 'engineer' ||
        ownEngineers > 1 ||
        enemyMinesRemaining <= 0 ||
        targetIsEnemy ||
        !to
      ) {
        return 0
      }
      // 朝所分配的排雷 / 高疑似炸弹目标推进时，允许离开铁路或行营
      if (engineerTargetApproachBonus(game, seat, move, belief) > 0) return 0
      if (to.kind === 'camp' || railNodeIds.has(move.to)) return 0
      return -1.2
    },
  },
  {
    id: 'engineerRailEndgame',
    description: '残局工兵保持铁路机动，但只保留极小偏好避免无目的绕行',
    category: 'mobility',
    phase: 'endgame',
    weight: 1,
    bonus: ({ game, seat, attacker, belief, to, move }) => {
      if (attacker.type !== 'engineer') return 0
      // 工兵机动只在朝分配的排雷 / 高疑似炸弹目标推进时生效，避免无目的绕行
      if (engineerTargetApproachBonus(game, seat, move, belief) <= 0) return 0
      let value = 0
      if (railNodeIds.has(move.to)) value += 0.15
      if (to?.kind === 'camp') value += 0.15
      return value
    },
  },
  {
    id: 'flagApproach',
    description: '残局鼓励向敌方军旗候选位置逼近，形成夺旗压力',
    category: 'attack',
    phase: 'endgame',
    weight: 1,
    bonus: ({ enemyFlagNodes, enemyMinesRemaining, attacker, from, to, move }) => {
      if (enemyFlagNodes.length === 0 || !from || !to) return 0
      if (attacker.type === 'engineer' && enemyMinesRemaining > 0) return 0
      const before = minDistance(enemyFlagNodes, move.from)
      const after = minDistance(enemyFlagNodes, move.to)
      if (!Number.isFinite(before) || !Number.isFinite(after)) return 0
      const weight = attacker.type === 'engineer' ? 1.2 : 1
      return clamp((before - after) * weight, -1.5, 3)
    },
  },
  {
    id: 'flagDefense',
    description: '己方军旗附近出现敌子时，鼓励回防或守住军旗邻位',
    category: 'defense',
    phase: 'endgame',
    weight: 1,
    bonus: ({ enemyNearOwnFlag, ownFlagNodes, from, to, move }) => {
      if (!enemyNearOwnFlag || ownFlagNodes.length === 0 || !from || !to) return 0
      const before = minDistance(ownFlagNodes, move.from)
      const after = minDistance(ownFlagNodes, move.to)
      if (!Number.isFinite(before) || !Number.isFinite(after)) return 0
      return clamp((before - after) * 0.8, -1.5, 2.2)
    },
  },
  {
    id: 'flagGuardHold',
    description: '残局敌方真实威胁己方军旗时，主动占据军旗邻位进行保护',
    category: 'defense',
    phase: 'endgame',
    weight: 1,
    bonus: ({ ownFlagNodes, move, attacker, enemyNearOwnFlag }) =>
      enemyNearOwnFlag &&
      attacker.type !== 'flag' &&
      ownFlagNodes.some((nodeId) => roadAdjacency[nodeId]?.includes(move.to))
        ? 1
        : 0,
  },
  {
    id: 'campMobility',
    description: '残局优先利用行营安全格与铁路要道保持机动，工兵不占额外便宜',
    category: 'mobility',
    phase: 'endgame',
    weight: 1,
    bonus: ({ game, seat, belief, to, move, attacker }) => {
      if (
        attacker.type === 'engineer' &&
        engineerTargetApproachBonus(game, seat, move, belief) <= 0
      ) {
        return 0
      }
      let value = 0
      if (to?.kind === 'camp') value += attacker.type === 'engineer' ? 0.15 : 0.5
      if (to?.kind === 'center') value += attacker.type === 'engineer' ? 0.1 : 0.3
      if (attacker.type === 'engineer' && railNodeIds.has(move.to)) value += 0.1
      return value
    },
  },
  {
    id: 'bombFinish',
    description: '残局炸弹优先寻找已知或高价值目标完成交换',
    category: 'conversion',
    phase: 'endgame',
    weight: 1,
    bonus: ({ attacker, targetIsEnemy, estimate }) => {
      if (attacker.type !== 'bomb' || !targetIsEnemy || !estimate) return 0
      if (estimate.value >= 50) return 1.5
      if (estimate.value <= 20) return -1
      return 0
    },
  },
  {
    id: 'lastBombPreserve',
    description: '只剩最后一颗炸弹时，避免换取低价值目标或地雷',
    category: 'conversion',
    phase: 'endgame',
    weight: 1,
    bonus: ({ attacker, ownBombs, targetIsEnemy, estimate }) => {
      if (attacker.type !== 'bomb' || ownBombs > 1 || !targetIsEnemy || !estimate) return 0
      if (estimate.mineProbability > 0.4 || estimate.value < 38) return -1.2
      return 0
    },
  },
  {
    id: 'avoidMineSacrifice',
    description: '残局非工兵避免用有生力量攻击高概率地雷',
    category: 'conversion',
    phase: 'endgame',
    weight: 1,
    bonus: ({ attacker, targetIsEnemy, estimate }) => {
      if (attacker.type === 'engineer' || attacker.type === 'bomb' || !targetIsEnemy || !estimate) {
        return 0
      }
      if (estimate.mineProbability <= 0.4) return 0
      return -estimate.mineProbability * 2.5
    },
  },
  {
    id: 'enemyPressure',
    description: '敌方剩余棋子很少时，鼓励主动攻击与施压，避免错失战机',
    category: 'tempo',
    phase: 'endgame',
    weight: 1,
    bonus: ({ enemyRemaining, targetIsEnemy, attacker }) =>
      enemyRemaining > 0 && enemyRemaining <= 2 && targetIsEnemy
        ? attacker.type === 'engineer'
          ? 0.8
          : 1
        : 0,
  },
]

/**
 * 残局知识库移动偏好：结合公开棋盘、己方棋子与暗子信念估算，
 * 同类规则先按分组封顶，再乘残局权重并截断，避免压过精确搜索评估。
 */
export const endgameKnowledgeBonus = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
  tuningOverrides?: Partial<AiTuning>,
): number => {
  if (!isEndgame(game, tuningOverrides)) return 0
  const attacker = game.board[move.from]
  if (!attacker || attacker.owner !== seat) return 0

  const team = game.teams?.[seat] ?? teamOf(seat)
  const teamOfOwner = (owner: Seat): Team => game.teams?.[owner] ?? teamOf(owner)
  const hiddenNodes = new Set<string>()
  belief.hidden.forEach((nodeIds) => nodeIds.forEach((nodeId) => hiddenNodes.add(nodeId)))

  const ownFlagNodes: string[] = []
  const enemyOwners = new Set<Seat>()
  let ownEngineers = 0
  let ownBombs = 0
  let enemyMinesRemaining = 0
  let enemyRemaining = 0
  let enemyNearOwnFlag = false

  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (!piece) continue
    const ownTeam = teamOfOwner(piece.owner) === team
    if (ownTeam) {
      if (!hiddenNodes.has(nodeId)) {
        if (piece.type === 'engineer') ownEngineers += 1
        if (piece.type === 'bomb') ownBombs += 1
      }
      if (piece.owner === seat && piece.type === 'flag') ownFlagNodes.push(nodeId)
      continue
    }
    if (game.eliminated[piece.owner]) continue
    enemyOwners.add(piece.owner)
    enemyRemaining += 1
    if (piece.type === 'mine' && !hiddenNodes.has(nodeId)) enemyMinesRemaining += 1
  }
  for (const owner of enemyOwners) {
    const seatBelief = belief.seats.get(owner)
    if (seatBelief) enemyMinesRemaining += seatBelief.counts.mine ?? 0
  }

  const enemyFlagNodes: string[] = []
  for (const owner of enemyOwners) {
    for (const nodeId of belief.seats.get(owner)?.flagNodes ?? []) {
      if (!enemyFlagNodes.includes(nodeId)) enemyFlagNodes.push(nodeId)
    }
    // 当前视角可见（含已亮军旗）的军旗位置可直接使用
    for (const [nodeId, piece] of Object.entries(game.board)) {
      if (piece?.owner !== owner || piece.type !== 'flag' || hiddenNodes.has(nodeId)) continue
      if (!enemyFlagNodes.includes(nodeId)) enemyFlagNodes.push(nodeId)
    }
  }

  if (ownFlagNodes.length > 0) {
    for (const [nodeId, piece] of Object.entries(game.board)) {
      if (!piece || teamOfOwner(piece.owner) === team) continue
      // 可见的不可移动棋子（地雷 / 军旗）不构成实际威胁；暗子按潜在可移动处理
      if (!hiddenNodes.has(nodeId) && (piece.type === 'mine' || piece.type === 'flag')) continue
      if (minDistance(ownFlagNodes, nodeId) <= 2) {
        enemyNearOwnFlag = true
        break
      }
    }
  }

  const target = game.board[move.to]
  const targetIsEnemy = Boolean(target && teamOfOwner(target.owner) !== team)
  const estimate = targetIsEnemy ? estimateTarget(game, move, belief) : null
  const context: EndgameKnowledgeContext = {
    game,
    seat,
    move,
    attacker,
    from: nodesById[move.from],
    to: nodesById[move.to],
    team,
    ownEngineers,
    ownBombs,
    ownFlagNodes,
    enemyFlagNodes,
    enemyMinesRemaining,
    enemyRemaining,
    enemyNearOwnFlag,
    targetIsEnemy,
    estimate,
    belief,
  }

  const tuning = resolveTuning(tuningOverrides)
  const totals = new Map<KnowledgeCategory, number>()
  for (const rule of ENDGAME_KNOWLEDGE_RULES) {
    const value = rule.bonus(context) * rule.weight
    if (value === 0) continue
    totals.set(rule.category, (totals.get(rule.category) ?? 0) + value)
  }
  let bonus = 0
  for (const [category, value] of totals) {
    const cap = ENDGAME_CATEGORY_CAPS[category]
    bonus += clamp(value, -cap, cap)
  }
  return clamp(bonus * tuning.endgameKnowledgeWeight, -4, 6)
}
