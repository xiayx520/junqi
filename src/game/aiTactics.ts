import { nodesById, railIncidence, railNodeIds, roadAdjacency } from './board.ts'
import { boardDistance, distanceToFlag, PIECE_VALUE } from './aiEval.ts'
import { isEndgame } from './aiEndgame.ts'
import type { AiTuning } from './aiTuning.ts'
import { teamOf } from './pieces.ts'
import type { BeliefModel } from './aiBelief.ts'
import type { GameState, Move, MoveRecord, PieceType, Seat } from './types.ts'

export interface TargetEstimate {
  value: number
  mineProbability: number
  bombProbability: number
  bigProbability: number
  known: boolean
  flagGuard: boolean
}

const BIG_TYPES = new Set<PieceType>(['commander', 'armyCommander', 'divisionCommander'])
// 暗子炸弹概率达到该阈值时，视为高疑似炸弹目标
export const HIGH_BOMB_PROBABILITY = 0.3
// 暗子大子概率达到该阈值时，视为高疑似大子目标
export const HIGH_BIG_SUSPICION = 0.5
// 只剩最后一颗炸弹时，只接近置信度更高的暗子大子目标
const LAST_BOMB_BIG_SUSPICION = 0.65
const BOMB_APPROACH_BONUS = 5.5
// 没有行营躲避风险时，暗子必须达到较高置信度才值得用工兵主动引爆，
// 避免把“典型炸弹位”的普通大子误当炸弹而损失工兵。
const BOMB_CONFIDENCE_ATTACK = 0.6

// 高疑似炸弹：除绝对概率外，也识别敌方后场未移动过的典型炸弹位
// （当前暗子信念对后排静止暗子的炸弹概率约 0.1～0.12，但位置先验明确指向炸弹）
const isHighBombSuspicionNode = (
  nodeId: string,
  belief: BeliefModel,
  targetOwner: Seat,
  bombProbability: number,
): boolean => {
  if (bombProbability >= HIGH_BOMB_PROBABILITY) return true
  if (bombProbability < 0.1) return false
  const node = nodesById[nodeId]
  if (!node || node.seat !== targetOwner) return false
  if (node.r < 2 || node.r > 4) return false
  const bombWeight = belief.seats.get(targetOwner)?.weights.get(nodeId)?.bomb
  return bombWeight === undefined || bombWeight >= 0.9
}

export const isHighBombSuspicion = (
  move: Move,
  belief: BeliefModel,
  targetOwner: Seat,
  bombProbability: number,
): boolean =>
  isHighBombSuspicionNode(move.to, belief, targetOwner, bombProbability)

// 目标邻接空行营时，炸弹下一步可以躲入行营，需要尽快引爆
const canHideInCampNextTurn = (game: GameState, targetNodeId: string): boolean =>
  (roadAdjacency[targetNodeId] ?? []).some(
    (nodeId) => nodesById[nodeId]?.kind === 'camp' && !game.board[nodeId],
  )

// 工兵是否值得对暗子目标直接实施炸弹引爆：
// 高置信度炸弹，或邻接空行营、可能下一手躲入行营的高疑似炸弹。
export const shouldAttackHighBomb = (
  game: GameState,
  move: Move,
  belief: BeliefModel,
  targetOwner: Seat,
  bombProbability: number,
): boolean => {
  if (!isHighBombSuspicion(move, belief, targetOwner, bombProbability)) return false
  if (bombProbability >= BOMB_CONFIDENCE_ATTACK) return true
  return canHideInCampNextTurn(game, move.to)
}

const teamOfOwnerOf = (game: GameState, owner: Seat): 0 | 1 =>
  game.teams?.[owner] ?? teamOf(owner)

// 汇总敌方军旗目标：已亮 / 可见军旗取真实位置，未亮军旗只使用信念候选位置
export const enemyFlagTargets = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
): { hiddenNodes: Set<string>; flagNodes: string[] } => {
  const hiddenNodes = new Set<string>()
  belief.hidden.forEach((nodeIds) => nodeIds.forEach((nodeId) => hiddenNodes.add(nodeId)))
  const team = teamOfOwnerOf(game, seat)
  const flagNodes = new Set<string>()
  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (!piece || teamOfOwnerOf(game, piece.owner) === team) continue
    if (hiddenNodes.has(nodeId)) continue
    if (piece.type === 'flag') flagNodes.add(nodeId)
  }
  belief.seats.forEach((seatBelief, owner) => {
    if (teamOfOwnerOf(game, owner) === team) return
    seatBelief.flagNodes.forEach((nodeId) => flagNodes.add(nodeId))
  })
  return { hiddenNodes, flagNodes: [...flagNodes] }
}

// 估算指定落点目标的期望价值与棋种概率；可见目标直接使用真实棋种
const estimateTargetNode = (
  game: GameState,
  targetNodeId: string,
  belief: BeliefModel,
): TargetEstimate | null => {
  const target = game.board[targetNodeId]
  if (!target) return null
  const hiddenNodes = new Set<string>()
  belief.hidden.forEach((nodeIds) => nodeIds.forEach((nodeId) => hiddenNodes.add(nodeId)))
  const visibleFlags: string[] = []
  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (!piece || piece.owner !== target.owner) continue
    if (hiddenNodes.has(nodeId)) continue
    if (piece.type === 'flag') visibleFlags.push(nodeId)
  }
  const seatBelief = belief.seats.get(target.owner)
  if (seatBelief?.allowed.has(targetNodeId)) {
    // 暗子只使用信念给出的全局约束后验概率，不读取真实棋种
    const visibleFlagNodes = [...new Set([...seatBelief.flagNodes, ...visibleFlags])]
    const flagGuard = visibleFlagNodes.some((nodeId) =>
      roadAdjacency[nodeId]?.includes(targetNodeId),
    )
    const posterior = seatBelief.probabilities.get(targetNodeId)
    if (posterior) {
      let expectedValue = 0
      let mineProbability = 0
      let bombProbability = 0
      let bigProbability = 0
      let total = 0
      for (const [type, probability] of Object.entries(posterior) as Array<
        [PieceType, number]
      >) {
        if (probability <= 0) continue
        total += probability
        expectedValue += PIECE_VALUE[type] * probability
        if (type === 'mine') mineProbability += probability
        if (type === 'bomb') bombProbability += probability
        if (BIG_TYPES.has(type)) bigProbability += probability
      }
      if (total > 0) {
        return {
          value: expectedValue / total,
          mineProbability: mineProbability / total,
          bombProbability: bombProbability / total,
          bigProbability: bigProbability / total,
          known: false,
          flagGuard,
        }
      }
    }
    // 兼容没有 posterior 的模型构造（正常 buildBelief 均会生成）
    const allowed = seatBelief.allowed.get(targetNodeId) ?? []
    const types = allowed.length > 0 ? allowed : Object.keys(seatBelief.counts)
    const weights = seatBelief.weights.get(targetNodeId)
    let weighted = 0
    let totalWeight = 0
    let mineWeight = 0
    let bombWeight = 0
    let bigWeight = 0
    for (const type of types as PieceType[]) {
      const count = seatBelief.counts[type] ?? 0
      if (count <= 0) continue
      const weight = count * (weights?.[type] ?? 1)
      weighted += PIECE_VALUE[type] * weight
      totalWeight += weight
      if (type === 'mine') mineWeight += weight
      if (type === 'bomb') bombWeight += weight
      if (BIG_TYPES.has(type)) bigWeight += weight
    }
    if (totalWeight > 0) {
      return {
        value: weighted / totalWeight,
        mineProbability: mineWeight / totalWeight,
        bombProbability: bombWeight / totalWeight,
        bigProbability: bigWeight / totalWeight,
        known: false,
        flagGuard,
      }
    }
  }
  const knownType = target.type
  const flagGuard = visibleFlags.some((nodeId) => roadAdjacency[nodeId]?.includes(targetNodeId))
  return {
    value: PIECE_VALUE[knownType],
    mineProbability: knownType === 'mine' ? 1 : 0,
    bombProbability: knownType === 'bomb' ? 1 : 0,
    bigProbability: BIG_TYPES.has(knownType) ? 1 : 0,
    known: true,
    flagGuard,
  }
}

export const estimateTarget = (
  game: GameState,
  move: Move,
  belief: BeliefModel,
): TargetEstimate | null => estimateTargetNode(game, move.to, belief)

interface MineConfidence {
  count: number
  slots: number
  concentration: number
}

// 计算某个敌方座位仍有地雷的合法暗格数与期望剩余地雷数，
// 用于优先选择地雷候选格更少、置信度更高的敌方目标。
const mineConfidenceForOwner = (
  belief: BeliefModel,
  owner: Seat,
): MineConfidence => {
  const seatBelief = belief.seats.get(owner)
  if (!seatBelief) return { count: 0, slots: 0, concentration: 0 }
  let slots = 0
  for (const nodeId of belief.hidden.get(owner) ?? []) {
    const node = nodesById[nodeId]
    if (!node || node.kind === 'hq' || node.r > 1) continue
    if (!(seatBelief.allowed.get(nodeId) ?? []).includes('mine')) continue
    slots += 1
  }
  const count = seatBelief.counts.mine ?? 0
  return {
    count,
    slots,
    concentration: slots > 0 ? Math.min(1, count / slots) : 0,
  }
}

export interface EngineerTarget {
  nodeId: string
  owner: Seat
  kind: 'mine' | 'bomb'
  priority: number
}

// 工兵寻路邻接：道路单步 + 铁路相邻段，规划路线时绕开当前有棋子的节点。
const transitNeighbors = new Map<string, string[]>()
for (const nodeId of Object.keys(nodesById)) {
  const neighbors = new Set<string>()
  for (const neighbor of roadAdjacency[nodeId] ?? []) neighbors.add(neighbor)
  for (const incidence of railIncidence[nodeId] ?? []) neighbors.add(incidence.to)
  transitNeighbors.set(nodeId, [...neighbors])
}

// 规划工兵接近目标路线时，空格代价为 1，有棋子的节点代价更高而不是硬阻挡：
// 这样既能绕开堵路棋子，也能在满盘阶段保留“往目标方向走”的梯度。
const OCCUPIED_ROUTE_COST = 6
const routeCostCache = new WeakMap<object, Map<string, Map<string, number>>>()

const routeCostMap = (game: GameState, targetNodeId: string): Map<string, number> => {
  let byTarget = routeCostCache.get(game.board)
  if (!byTarget) {
    byTarget = new Map()
    routeCostCache.set(game.board, byTarget)
  }
  const cached = byTarget.get(targetNodeId)
  if (cached) return cached
  const distances = new Map<string, number>([[targetNodeId, 0]])
  const visited = new Set<string>()
  while (visited.size < transitNeighbors.size) {
    let current: string | null = null
    let best = Number.POSITIVE_INFINITY
    distances.forEach((distance, nodeId) => {
      if (visited.has(nodeId) || distance >= best) return
      best = distance
      current = nodeId
    })
    if (current === null) break
    const nodeId: string = current
    visited.add(nodeId)
    const stepCost =
      nodeId === targetNodeId ? 1 : game.board[nodeId] ? OCCUPIED_ROUTE_COST : 1
    const candidate = best + stepCost
    for (const neighbor of transitNeighbors.get(nodeId) ?? []) {
      if (visited.has(neighbor)) continue
      const existing = distances.get(neighbor)
      if (existing === undefined || candidate < existing) {
        distances.set(neighbor, candidate)
      }
    }
  }
  byTarget.set(targetNodeId, distances)
  return distances
}

// 当前工兵到目标的规划路线代价（包含需要绕开或等待挪开的拦路棋子代价）
const engineerRouteDistance = (
  game: GameState,
  fromNodeId: string,
  targetNodeId: string,
): number => routeCostMap(game, targetNodeId).get(fromNodeId) ?? Number.POSITIVE_INFINITY

// 统计敌方仍可能存在的地雷：可见地雷 + 信念中暗子地雷期望
export const enemyMinesRemaining = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
): number => {
  const team = teamOfOwnerOf(game, seat)
  const hiddenNodes = new Set<string>()
  belief.hidden.forEach((nodeIds) => nodeIds.forEach((nodeId) => hiddenNodes.add(nodeId)))
  let count = 0
  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (!piece || teamOfOwnerOf(game, piece.owner) === team) continue
    if (!hiddenNodes.has(nodeId) && piece.type === 'mine') count += 1
  }
  belief.seats.forEach((seatBelief, owner) => {
    if (teamOfOwnerOf(game, owner) === team) return
    count += seatBelief.counts.mine ?? 0
  })
  return count
}

// 工兵目标优先级只来自公开棋盘与暗子信念，不读取暗子真实棋种
const collectEngineerTargets = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
): EngineerTarget[] => {
  const team = teamOfOwnerOf(game, seat)
  const targets: EngineerTarget[] = []
  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (!piece || teamOfOwnerOf(game, piece.owner) === team) continue
    const node = nodesById[nodeId]
    if (!node || node.kind === 'hq') continue
    const estimate = estimateTargetNode(game, nodeId, belief)
    if (!estimate) continue
    const campRisk = canHideInCampNextTurn(game, nodeId)
    if (estimate.known) {
      if (piece.type === 'mine') {
        targets.push({
          nodeId,
          owner: piece.owner,
          kind: 'mine',
          priority: 100 + (estimate.flagGuard ? 20 : 0) + (node.r <= 1 ? 5 : 0),
        })
      } else if (piece.type === 'bomb') {
        targets.push({
          nodeId,
          owner: piece.owner,
          kind: 'bomb',
          priority: 55 + (campRisk ? 15 : 0),
        })
      }
      continue
    }
    const row = node.r
    const mineProb = estimate.mineProbability
    const bombProb = estimate.bombProbability
    const mineConfidence = mineConfidenceForOwner(belief, piece.owner)
    const mineScore =
      mineProb >= 0.3
        ? mineProb * 55 +
          mineConfidence.concentration * 55 +
          (mineProb >= 0.75 ? 5 : 0) +
          (mineConfidence.slots <= 3 ? 4 : 0) +
          (estimate.flagGuard ? 6 : 0) +
          (row <= 1 ? 4 : 0)
        : 0
    const highBomb =
      isHighBombSuspicionNode(nodeId, belief, piece.owner, bombProb) &&
      (bombProb >= BOMB_CONFIDENCE_ATTACK || campRisk)
    const bombScore = highBomb
      ? 32 +
        bombProb * 30 +
        (campRisk ? 18 : 0) +
        (bombProb >= HIGH_BOMB_PROBABILITY ? 8 : 0)
      : 0
    if (mineScore <= 0 && bombScore <= 0) continue
    targets.push({
      nodeId,
      owner: piece.owner,
      kind: mineScore >= bombScore ? 'mine' : 'bomb',
      priority: Math.max(mineScore, bombScore),
    })
  }
  return targets
}

/**
 * 多工兵目标分配：按“目标优先级 - 距离惩罚”全局贪心匹配，
 * 让同一方的多名工兵尽量分头处理不同地雷 / 高疑似炸弹，而不是扎堆追同一个目标。
 */
export const assignEngineerTargets = (
  game: GameState,
  seat: Seat,
  belief: BeliefModel,
): Map<string, EngineerTarget> => {
  const assignment = new Map<string, EngineerTarget>()
  const engineers: Array<{ id: string; nodeId: string }> = []
  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (piece && piece.owner === seat && piece.type === 'engineer') {
      engineers.push({ id: piece.id, nodeId })
    }
  }
  if (engineers.length === 0) return assignment
  const targets = collectEngineerTargets(game, seat, belief)
  if (targets.length === 0) return assignment

  const pairs: Array<{
    engineer: { id: string; nodeId: string }
    target: EngineerTarget
    score: number
  }> = []
  for (const engineer of engineers) {
    for (const target of targets) {
      const distance = engineerRouteDistance(game, engineer.nodeId, target.nodeId)
      if (!Number.isFinite(distance)) continue
      pairs.push({
        engineer,
        target,
        score: target.priority - distance * 1.25,
      })
    }
  }
  pairs.sort(
    (a, b) =>
      b.score - a.score ||
      a.engineer.id.localeCompare(b.engineer.id) ||
      a.target.nodeId.localeCompare(b.target.nodeId),
  )
  const usedEngineers = new Set<string>()
  const usedTargets = new Set<string>()
  for (const pair of pairs) {
    if (usedEngineers.has(pair.engineer.id) || usedTargets.has(pair.target.nodeId)) continue
    usedEngineers.add(pair.engineer.id)
    usedTargets.add(pair.target.nodeId)
    assignment.set(pair.engineer.id, pair.target)
  }
  return assignment
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

/**
 * 工兵向自己分到的排雷 / 高疑似炸弹目标靠近的无吃子推进奖励。
 * 只使用公开位置、己方工兵与信念目标，不读取暗子真实棋种。
 */
export const engineerTargetApproachBonus = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
): number => {
  const attacker = game.board[move.from]
  if (!attacker || attacker.owner !== seat || attacker.type !== 'engineer') return 0
  if (game.board[move.to]) return 0
  const target = assignEngineerTargets(game, seat, belief).get(attacker.id)
  if (!target) return 0
  const routeCosts = routeCostMap(game, target.nodeId)
  const before = routeCosts.get(move.from)
  const after = routeCosts.get(move.to)
  if (before !== undefined && after !== undefined && after < before) {
    const step = Math.min(2, before - after)
    const value = Math.min(3.4, 1 + target.priority * 0.022) * step
    return after === 1 ? value + 1.2 : value
  }
  // 堵路导致绕行代价暂时持平：若静态距离确实更近，仍视为朝目标靠近，
  // 避免工兵在拥堵路口无意义横向空走。
  const staticBefore = boardDistance(move.from, target.nodeId)
  const staticAfter = boardDistance(move.to, target.nodeId)
  if (Number.isFinite(staticBefore) && staticAfter < staticBefore) {
    return Math.min(1.5, 0.75 * Math.min(2, staticBefore - staticAfter))
  }
  // 工兵被困在行营时先给出营方向的小额引导，避免因为绕路代价暂未下降而一直蹲营。
  const fromNode = nodesById[move.from]
  const toNode = nodesById[move.to]
  if (fromNode?.kind === 'camp' && toNode?.kind !== 'camp') return 0.8
  return 0
}

export const engineerMoveAdvancesTarget = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
): boolean => engineerTargetApproachBonus(game, seat, move, belief) > 0

/**
 * 工兵排雷、避雷与炸弹交换的战术偏好：
 * - 工兵优先攻击地雷概率高、尤其是可能在护卫军旗的暗子；
 * - 工兵可主动引爆高疑似炸弹（尤其邻接空行营、可能躲避的炸弹），不再把疑似炸弹当纯风险；
 * - 对普通大子 / 非地雷目标仍明确扣分，避免无意义送死；
 * - 炸弹优先攻击已知的大棋，并在四暗下依据信念主动靠近高疑似大子；
 * - 非工兵按“小棋换炸弹 / 大子换炸弹”评估；
 * - 无目标的工兵前压离开铁路且不靠近候选军旗时小幅扣分。
 */
export const tacticalBonus = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
  records?: readonly MoveRecord[],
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
  Object.entries(game.board).forEach(([nodeId, piece]) => {
    if (!piece) return
    const own = teamOfOwner(piece.owner) === team
    if (!own || hiddenNodes.has(nodeId)) return
    if (piece.type === 'engineer') ownEngineers += 1
    if (piece.type === 'bomb') ownBombs += 1
  })
  const enemyMines = enemyMinesRemaining(game, seat, belief)
  if (!target) {
    if (BIG_TYPES.has(attacker.type)) {
      const fromNode = nodesById[move.from]
      const toNode = nodesById[move.to]
      if (fromNode?.kind === 'camp' && toNode?.kind !== 'camp' && records) {
        const own = records
          .filter((record) => record.seat === seat)
          .slice()
          .sort((a, b) => a.index - b.index)
        let lastPieceMove: MoveRecord | undefined
        for (const record of own) {
          if (record.pieceId === attacker.id) lastPieceMove = record
        }
        if (lastPieceMove && lastPieceMove.to === move.from) {
          const dwell = own.filter((record) => record.index > lastPieceMove!.index).length
          // 大子已在行营连续停留多个己方回合：逐回合提高出营优先级，避免长期蹲营不出。
          if (dwell >= 3) return Math.min(6, (dwell - 2) * 1.2)
        }
      }
    }
    if (attacker.type === 'engineer') {
      const node = nodesById[move.to]
      const approach = engineerTargetApproachBonus(game, seat, move, belief)
      const { flagNodes } = enemyFlagTargets(game, seat, belief)
      const nearGoal = flagNodes.some(
        (flagNode) =>
          roadAdjacency[flagNode]?.includes(move.to) ||
          distanceToFlag(flagNode, move.to) <= 1,
      )
      const enemySide =
        node !== undefined &&
        (node.kind === 'center' ||
          (node.seat !== null && teamOfOwner(node.seat) !== team))
      if (approach > 0) return approach
      let penalty = enemySide && !railNodeIds.has(move.to) && !nearGoal ? -3 : 0
      // 已有排雷 / 炸弹目标却不朝目标推进，按空走扣分，让其他有进展的棋子优先行动。
      if (assignEngineerTargets(game, seat, belief).has(attacker.id)) penalty -= 2.5
      return penalty
    }
    // 炸弹提前移动到高疑似大棋附近，为下一回合换子做准备。
    // 四暗下敌方强子通常不可见，这里只依据信念模型推断，不读取真实棋种。
    if (attacker.type !== 'bomb') return 0
    const lastBomb = ownBombs <= 1
    const suspicionThreshold = lastBomb ? LAST_BOMB_BIG_SUSPICION : HIGH_BIG_SUSPICION
    let approachBest = 0
    for (const nodeId of roadAdjacency[move.to] ?? []) {
      const piece = game.board[nodeId]
      if (!piece || teamOfOwner(piece.owner) === team) continue
      if (hiddenNodes.has(nodeId)) {
        const estimate = estimateTargetNode(game, nodeId, belief)
        if (!estimate || estimate.known) continue
        if (estimate.bigProbability < suspicionThreshold) continue
        const score = (lastBomb ? 4 : BOMB_APPROACH_BONUS) * estimate.bigProbability
        approachBest = Math.max(approachBest, score)
        continue
      }
      if (PIECE_VALUE[piece.type] >= 50) approachBest = Math.max(approachBest, 5)
    }
    return approachBest
  }
  if (teamOfOwner(target.owner) === team) return 0

  const estimate = estimateTarget(game, move, belief)
  if (!estimate) return 0
  // 可见军旗直接视为最高优先级，炸弹与军旗同归于尽也能让对方全军覆没
  if (estimate.known && target.type === 'flag') return 100

  if (attacker.type === 'engineer') {
    const campHideRisk = canHideInCampNextTurn(game, move.to)
    if (estimate.known) {
      if (target.type === 'mine') return 36 + (estimate.flagGuard ? 8 : 0)
      // 已知炸弹：工兵可主动引爆；只剩最后工兵且敌方仍有地雷时略微保守
      if (target.type === 'bomb') {
        const lastEngineerNeeded = ownEngineers <= 1 && enemyMines > 0
        return 12 + (campHideRisk ? 6 : 0) - (lastEngineerNeeded ? 6 : 0)
      }
      if (estimate.value < 20) return -10
      if (estimate.value >= 50) return -14
      return -8
    }
    const mineProbability = estimate.mineProbability
    const bombProbability = estimate.bombProbability
    const row = nodesById[move.to]?.r
    const mineEligible = mineProbability >= 0.3 && (row === undefined || row <= 1)
    const highBombSuspicion = shouldAttackHighBomb(
      game,
      move,
      belief,
      target.owner,
      bombProbability,
    )
    const mineConfidence = mineConfidenceForOwner(belief, target.owner)
    let bonus = 0
    if (mineEligible) {
      bonus +=
        mineProbability * 46 +
        mineConfidence.concentration * 24 +
        (mineConfidence.slots <= 3 ? 6 : 0)
      if (mineProbability >= 0.75) bonus += 6
      if (row !== undefined && row <= 1) bonus += 4
      if (estimate.flagGuard) bonus += 4 + mineProbability * 4
    }
    // 高疑似炸弹：主动引爆，避免其躲进行营后无法攻击
    if (highBombSuspicion) {
      bonus += 14 + bombProbability * 24
      if (campHideRisk) bonus += 12
      if (bombProbability >= HIGH_BOMB_PROBABILITY) bonus += 4
    } else {
      bonus -= bombProbability * 22
    }
    bonus -= estimate.bigProbability * 24
    const otherProbability = Math.max(0, 1 - mineProbability - bombProbability)
    bonus -= otherProbability * 7
    // 既不像地雷也不像高疑似炸弹时，工兵不主动用排雷职责换普通子
    if (!mineEligible && !highBombSuspicion) bonus -= 14
    // 只剩一名工兵且敌方还有地雷时，不轻易拿最后工兵赌低概率目标；
    // 但高疑似炸弹仍可主动引爆，避免炸弹进营或威胁大子
    const lastEngineerNeeded = ownEngineers <= 1 && enemyMines > 0
    if (
      lastEngineerNeeded &&
      mineProbability < 0.35 &&
      !highBombSuspicion
    ) {
      bonus -= 12
    }
    if (lastEngineerNeeded && highBombSuspicion && !mineEligible) bonus -= 6
    return clamp(bonus, -38, 52)
  }

  if (attacker.type === 'bomb') {
    const expected = estimate.value
    let bonus = 0
    if (expected >= 50) bonus += 18 + (expected - 50) * 0.3
    else if (expected >= 38) bonus += 8
    else if (expected <= 20) bonus -= 12
    if (estimate.known && estimate.value < 30) bonus -= 10
    if (!estimate.known) {
      bonus -= estimate.mineProbability * 16
      bonus -= estimate.bombProbability * 24
    }
    // 只剩最后一颗炸弹时，避免继续换小棋或地雷
    if (ownBombs <= 1 && expected < 38) bonus -= 6
    return clamp(bonus, -26, 32)
  }

  if (!estimate.known) {
    let score = 0
    // 非工兵攻击高概率地雷会亏损，按攻击者价值扣分
    if (estimate.mineProbability > 0.2) {
      const risk = ownEngineers === 0 && enemyMines > 0 ? 0.7 : 0.5
      score -= estimate.mineProbability * PIECE_VALUE[attacker.type] * risk
    }
    // 疑似炸弹按交换价值处理：小棋换炸弹是赚的，大子换炸弹是亏的
    if (estimate.bombProbability > 0.1) {
      const attackerValue = PIECE_VALUE[attacker.type]
      const trade = PIECE_VALUE.bomb - attackerValue
      score += estimate.bombProbability * trade * (trade > 0 ? 0.8 : 1.5)
    }
    return clamp(score, -30, 15)
  }
  return 0
}

// 中盘僵持加压：连续无吃子达到该步数后，逐步提高向敌方军旗推进的权重
export const PROGRESS_PRESSURE_START = 12
export const PROGRESS_PRESSURE_FULL = 36
const ATTACK_CONTINUATION_BONUS = 1.2

const advancesTowardEnemyFlag = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
): boolean => {
  const { flagNodes } = enemyFlagTargets(game, seat, belief)
  return flagNodes.some((flagNode) => {
    const before = distanceToFlag(flagNode, move.from)
    const after = distanceToFlag(flagNode, move.to)
    return Number.isFinite(before) && Number.isFinite(after) && after < before
  })
}

const continuesFlagAdvance = (
  lastMove: MoveRecord,
  move: Move,
  attackerId: string,
  flagNodes: string[],
): boolean => {
  if (lastMove.pieceId !== attackerId || lastMove.to !== move.from) return false
  return flagNodes.some((flagNode) => {
    const prevBefore = distanceToFlag(flagNode, lastMove.from)
    const prevAfter = distanceToFlag(flagNode, lastMove.to)
    const before = distanceToFlag(flagNode, move.from)
    const after = distanceToFlag(flagNode, move.to)
    return (
      Number.isFinite(prevBefore) &&
      Number.isFinite(prevAfter) &&
      prevAfter < prevBefore &&
      Number.isFinite(before) &&
      Number.isFinite(after) &&
      (after < before || after === 1)
    )
  })
}

/**
 * 全程生效的进攻目标推进：向敌方军旗候选 / 已亮军旗靠近，建立邻位威胁。
 * 连续无吃子达到 `PROGRESS_PRESSURE_START` 后，权重逐步提高到最多 2 倍，
 * 避免中后盘长时间没有吃子时只做安全调动而与对手互相绕圈。
 * 上一手同一棋子已向同一军旗候选推进、本手继续推进或占住邻位时，
 * 追加少量主攻连续性奖励；原路折返因距离变大不会获得该奖励。
 */
export const offenseObjectiveBonus = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
  records?: readonly MoveRecord[],
): number => {
  const attacker = game.board[move.from]
  if (!attacker || attacker.owner !== seat) return 0
  if (attacker.type === 'flag' || attacker.type === 'mine') return 0
  // 地雷未清时，工兵不靠纯距离向军旗推进，优先执行排雷 / 高疑似炸弹目标
  if (attacker.type === 'engineer' && enemyMinesRemaining(game, seat, belief) > 0) return 0
  const { flagNodes } = enemyFlagTargets(game, seat, belief)
  if (flagNodes.length === 0) return 0
  const weight = attacker.type === 'engineer' ? 1.05 : 0.95
  let best = 0
  for (const flagNode of flagNodes) {
    const before = distanceToFlag(flagNode, move.from)
    const after = distanceToFlag(flagNode, move.to)
    if (!Number.isFinite(after)) continue
    let value = 0
    if (Number.isFinite(before) && after < before) {
      value += Math.min(2.2, before - after) * weight
    }
    if (after === 1) value += 1.5
    else if (after === 2) value += 0.4
    best = Math.max(best, value)
  }
  if (records && records.length > 0) {
    const own = records
      .filter((record) => record.seat === seat)
      .slice()
      .sort((a, b) => a.index - b.index)
    const lastOwn = own[own.length - 1]
    if (lastOwn && continuesFlagAdvance(lastOwn, move, attacker.id, flagNodes)) {
      best += ATTACK_CONTINUATION_BONUS
    }
  }
  const stalled = Math.max(0, game.noCaptureMoves - PROGRESS_PRESSURE_START)
  const pressure =
    1 + Math.min(1, stalled / Math.max(1, PROGRESS_PRESSURE_FULL - PROGRESS_PRESSURE_START))
  return clamp(best * pressure, 0, 6)
}

/**
 * 夺旗收束偏好：把“向军旗靠近”细化为可直接执行的夺旗动作。
 *
 * - 已知 / 可见军旗：直接夺旗获得最高优先级；
 * - 暗棋军旗候选位：攻击候选位、占住候选位邻点视为夺旗尝试；
 * - 清除守旗暗子 / 两格内继续逼近获得次级收束加分；
 * - 只在残局或连续无吃子僵持时放大，避免开局盲目冲 HQ；
 * - 只使用公开棋盘、己方棋子与暗子信念，不读取暗子真实棋种。
 */
export const flagConversionBonus = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
  tuning?: Partial<AiTuning>,
): number => {
  const attacker = game.board[move.from]
  if (!attacker || attacker.owner !== seat) return 0
  if (attacker.type === 'flag' || attacker.type === 'mine') return 0
  const { hiddenNodes, flagNodes } = enemyFlagTargets(game, seat, belief)
  if (flagNodes.length === 0) return 0
  const team = teamOfOwnerOf(game, seat)
  const target = game.board[move.to]
  const targetIsEnemy = Boolean(target && teamOfOwnerOf(game, target.owner) !== team)

  // 可见军旗可以直接判定；暗子棋种不读取，只按信念候选位处理
  if (target && targetIsEnemy && !hiddenNodes.has(move.to) && target.type === 'flag') {
    return 80
  }
  // 敌方地雷未清时，工兵不参与纯距离向候选军旗推进 / 排查，先完成排雷职责
  if (attacker.type === 'engineer' && enemyMinesRemaining(game, seat, belief) > 0) {
    return 0
  }

  // 未亮军旗的夺旗收束只在残局或连续无吃子僵持后启用，避免开局/中盘盲目冲 HQ
  const endgame = isEndgame(game, tuning)
  const conversionMode = endgame || game.noCaptureMoves >= PROGRESS_PRESSURE_FULL
  const visibleFlagNodes = flagNodes.filter(
    (nodeId) =>
      !hiddenNodes.has(nodeId) && game.board[nodeId]?.type === 'flag',
  )
  const activeFlagNodes = conversionMode ? flagNodes : visibleFlagNodes
  if (activeFlagNodes.length === 0) return 0

  let bonus = 0
  if (target && targetIsEnemy && activeFlagNodes.includes(move.to)) {
    const ownerCandidates = activeFlagNodes.filter(
      (nodeId) => game.board[nodeId]?.owner === target.owner,
    ).length
    const flagProbability = 1 / Math.max(1, ownerCandidates)
    const attackerFactor = attacker.type === 'engineer' ? 1.2 : 1
    bonus += (5 + 6 * flagProbability) * attackerFactor
  }

  // 只有新进入军旗候选邻位或清理守旗子时才给邻位加分，避免在邻位来回换位骗分
  let adjacencyBonus = 0
  for (const flagNode of activeFlagNodes) {
    if (!roadAdjacency[flagNode]?.includes(move.to)) continue
    if (nodesById[move.to]?.kind === 'hq') continue
    const before = distanceToFlag(flagNode, move.from)
    const newlyAdjacent = !Number.isFinite(before) || before > 1
    if (!newlyAdjacent && !targetIsEnemy) continue
    const owner = game.board[flagNode]?.owner
    const ownerCandidates = owner
      ? activeFlagNodes.filter((nodeId) => game.board[nodeId]?.owner === owner).length
      : activeFlagNodes.length
    const flagProbability = 1 / Math.max(1, ownerCandidates)
    let value = 3.5 + 4 * flagProbability
    if (targetIsEnemy && !activeFlagNodes.includes(move.to)) {
      const estimate = estimateTarget(game, move, belief)
      if (estimate?.flagGuard) value += 2 + 2 * flagProbability
    }
    adjacencyBonus = Math.max(adjacencyBonus, value)
  }
  bonus += adjacencyBonus

  // 两格内继续缩短距离作为次级收束，使靠近军旗候选的着法在未来能被验证搜索接上
  if (bonus === 0) {
    let advance = 0
    for (const flagNode of activeFlagNodes) {
      const before = distanceToFlag(flagNode, move.from)
      const after = distanceToFlag(flagNode, move.to)
      if (Number.isFinite(before) && Number.isFinite(after) && after < before && after <= 2) {
        advance = Math.max(advance, 1.2)
      }
    }
    bonus = advance
  }
  if (bonus <= 0) return 0

  if (!conversionMode) return clamp(bonus, 0, 80)
  const stalled = Math.max(0, game.noCaptureMoves - PROGRESS_PRESSURE_START)
  const pressure =
    1 + Math.min(0.5, (stalled / Math.max(1, PROGRESS_PRESSURE_FULL - PROGRESS_PRESSURE_START)) * 0.5)
  const endgameBoost = endgame ? 1.25 : 1
  return clamp(bonus * pressure * endgameBoost, 0, 80)
}

/**
 * 走子历史防折返 / 防原地打转。
 *
 * 四国军棋是四家轮转，`game.record` 只保存全场最近一步（通常来自上一个座位），
 * 不能用来判断「本座位上一步走了什么」，因此这里直接读取该座位的完整 `records`：
 * - 只约束不吃子的空走，吃子 / 试探有敌子的着法不在此列；
 * - 立即原路折返、回到该棋子最近几步到过的旧位会扣分；
 * - 同一枚棋子连续多个己方回合空走且没有向敌方军旗靠近时，惩罚随连续步数递增；
 * - 向敌方军旗候选推进的连续前进不视为绕圈，不额外惩罚。
 */
export const repetitionPenalty = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
  records?: readonly MoveRecord[],
): number => {
  const attacker = game.board[move.from]
  if (!attacker || attacker.owner !== seat) return 0
  if (game.board[move.to]) return 0
  const source: readonly MoveRecord[] =
    records && records.length > 0 ? records : game.record ? [game.record] : []
  const own = source
    .filter((record) => record.seat === seat)
    .slice()
    .sort((a, b) => a.index - b.index)
  if (own.length === 0) return 0

  const pieceMoves = own.filter((record) => record.pieceId === attacker.id)
  const isEngineer = attacker.type === 'engineer'
  let penalty = 0

  if (pieceMoves.length > 0) {
    const lastPieceMove = pieceMoves[pieceMoves.length - 1]
    if (move.from === lastPieceMove.to && move.to === lastPieceMove.from) {
      // 立即原路折返
      penalty += isEngineer ? 22 : 14
    } else {
      // 回到这枚棋子最近 4 步到过的旧位（排除当前所在位置与上一步落点）
      const recentNodes = new Set<string>()
      for (const record of pieceMoves.slice(-4)) {
        recentNodes.add(record.from)
        recentNodes.add(record.to)
      }
      recentNodes.delete(move.from)
      recentNodes.delete(lastPieceMove.to)
      if (recentNodes.has(move.to)) penalty += isEngineer ? 10 : 6
    }
  }

  // 同一枚棋子连续多个己方回合空走；若正在向敌方军旗靠近则视为正常推进
  let consecutiveQuiet = 0
  for (let index = own.length - 1; index >= 0; index -= 1) {
    const record = own[index]
    if (record.pieceId !== attacker.id) break
    if (record.capturedType !== null || record.outcome !== 'move') break
    consecutiveQuiet += 1
  }
  if (consecutiveQuiet >= 1) {
    const advancingFlag = advancesTowardEnemyFlag(game, seat, move, belief)
    const advancingEngineerTarget =
      isEngineer && engineerTargetApproachBonus(game, seat, move, belief) > 0
    if (!advancingFlag && !advancingEngineerTarget) {
      penalty += Math.min(3, consecutiveQuiet) * (isEngineer ? 5 : 3)
    }
  }

  return penalty === 0 ? 0 : -penalty
}
