import { nodesById, railNodeIds, roadAdjacency } from './board.ts'
import { distanceToFlag, PIECE_VALUE } from './aiEval.ts'
import { teamOf } from './pieces.ts'
import type { BeliefModel } from './aiBelief.ts'
import type { BoardNode, GameState, Move, MoveRecord, PieceType, Seat } from './types.ts'

export interface TargetEstimate {
  value: number
  mineProbability: number
  bombProbability: number
  bigProbability: number
  known: boolean
  flagGuard: boolean
}

const BIG_TYPES = new Set<PieceType>(['commander', 'armyCommander', 'divisionCommander'])
// AI 阵型里工兵集中出现的己方落点（行-列）
const ENGINEER_HOME_COORDS = new Set(['5-1', '5-3', '2-2', '3-1', '3-3', '4-2'])
// 暗子炸弹概率达到该阈值时，视为高疑似炸弹目标
export const HIGH_BOMB_PROBABILITY = 0.3

// 高疑似炸弹：除绝对概率外，也识别敌方后场未移动过的典型炸弹位
// （当前暗子信念对后排静止暗子的炸弹概率约 0.1～0.12，但位置先验明确指向炸弹）
export const isHighBombSuspicion = (
  move: Move,
  belief: BeliefModel,
  targetOwner: Seat,
  bombProbability: number,
): boolean => {
  if (bombProbability >= HIGH_BOMB_PROBABILITY) return true
  if (bombProbability < 0.1) return false
  const node = nodesById[move.to]
  if (!node || node.seat !== targetOwner) return false
  if (node.r < 2 || node.r > 4) return false
  const bombWeight = belief.seats.get(targetOwner)?.weights.get(move.to)?.bomb
  return bombWeight === undefined || bombWeight >= 0.9
}

// 目标邻接空行营时，炸弹下一步可以躲入行营，需要尽快引爆
const canHideInCampNextTurn = (game: GameState, targetNodeId: string): boolean =>
  (roadAdjacency[targetNodeId] ?? []).some(
    (nodeId) => nodesById[nodeId]?.kind === 'camp' && !game.board[nodeId],
  )

const positionPrior = (
  type: PieceType,
  nodeId: string,
  owner: Seat,
  flagGuard: boolean,
): number => {
  const node = nodesById[nodeId] as BoardNode | undefined
  if (!node) return 1
  const home = node.seat === owner
  switch (type) {
    case 'flag':
      return home && node.kind === 'hq' ? 1.6 : 0.1
    case 'mine': {
      if (!home) return 0.04
      const base = node.r === 1 ? 2.2 : node.r === 0 ? 0.55 : 0.1
      return flagGuard ? base * 1.5 : base
    }
    case 'bomb': {
      if (!home) return 0.8
      if (node.r >= 2 && node.r <= 4) return 1.35
      if (node.r <= 1) return 0.9
      return 0.25
    }
    case 'engineer': {
      if (!home) return 1
      if (ENGINEER_HOME_COORDS.has(`${node.r}-${node.c}`)) return 1.8
      return railNodeIds.has(nodeId) ? 1.2 : 1
    }
    case 'commander':
    case 'armyCommander':
    case 'divisionCommander':
      if (!home) return 1.1
      if (node.r >= 3 && node.r <= 5) return 1.55
      if (node.r <= 1) return 0.4
      return 1
    default:
      return 1
  }
}

const teamOfOwnerOf = (game: GameState, owner: Seat): 0 | 1 =>
  game.teams?.[owner] ?? teamOf(owner)

// 汇总敌方军旗目标：已亮 / 可见军旗取真实位置，未亮军旗只使用信念候选位置
const enemyFlagTargets = (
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

// 估算暗子目标的期望价值与棋种概率；可见目标直接使用真实棋种
export const estimateTarget = (
  game: GameState,
  move: Move,
  belief: BeliefModel,
): TargetEstimate | null => {
  const target = game.board[move.to]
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
  if (seatBelief?.allowed.has(move.to)) {
    // 暗子只使用信念允许的棋种、剩余数量与位置先验，不读取真实棋种
    const flagNodes = [...new Set([...seatBelief.flagNodes, ...visibleFlags])]
    const flagGuard = flagNodes.some((nodeId) => roadAdjacency[nodeId]?.includes(move.to))
    const allowed = seatBelief.allowed.get(move.to) ?? []
    const types = allowed.length > 0 ? allowed : Object.keys(seatBelief.counts)
    const weights = seatBelief.weights.get(move.to)
    let weighted = 0
    let totalWeight = 0
    let mineWeight = 0
    let bombWeight = 0
    let bigWeight = 0
    for (const type of types as PieceType[]) {
      const count = seatBelief.counts[type] ?? 0
      if (count <= 0) continue
      const weight =
        count *
        (weights?.[type] ?? 1) *
        positionPrior(type, move.to, target.owner, flagGuard)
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
  const flagGuard = visibleFlags.some((nodeId) => roadAdjacency[nodeId]?.includes(move.to))
  return {
    value: PIECE_VALUE[knownType],
    mineProbability: knownType === 'mine' ? 1 : 0,
    bombProbability: knownType === 'bomb' ? 1 : 0,
    bigProbability: BIG_TYPES.has(knownType) ? 1 : 0,
    known: true,
    flagGuard,
  }
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

/**
 * 工兵排雷、避雷与炸弹交换的战术偏好：
 * - 工兵优先攻击地雷概率高、尤其是可能在护卫军旗的暗子；
 * - 工兵可主动引爆高疑似炸弹（尤其邻接空行营、可能躲避的炸弹），不再把疑似炸弹当纯风险；
 * - 对普通大子 / 非地雷目标仍明确扣分，避免无意义送死；
 * - 炸弹优先攻击已知的大棋，非工兵按“小棋换炸弹 / 大子换炸弹”评估；
 * - 无目标的工兵前压离开铁路且不靠近候选军旗时小幅扣分。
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
    if (!own && !hiddenNodes.has(nodeId) && piece.type === 'mine') enemyMines += 1
  })
  belief.seats.forEach((seatBelief, owner) => {
    if (teamOfOwner(owner) !== team) enemyMines += seatBelief.counts.mine ?? 0
  })
  if (!target) {
    if (attacker.type === 'engineer') {
      const node = nodesById[move.to]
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
      if (enemySide && !railNodeIds.has(move.to) && !nearGoal) return -3
      return 0
    }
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
    let bonus = mineProbability * 46
    const row = nodesById[move.to]?.r
    if (row !== undefined && row <= 1) bonus += mineProbability * 4
    if (estimate.flagGuard) bonus += mineProbability * 18 + (mineProbability > 0.2 ? 3 : 0)
    const lastEngineerNeeded = ownEngineers <= 1 && enemyMines > 0
    // 工兵换炸弹本身赚子：按交换价值计入，而不是把疑似炸弹当纯风险重罚
    bonus +=
      bombProbability *
      (PIECE_VALUE.bomb - PIECE_VALUE.engineer) *
      (lastEngineerNeeded ? 0.6 : 1)
    // 高疑似炸弹：主动引爆，避免其躲进行营后无法攻击
    const highBombSuspicion = isHighBombSuspicion(move, belief, target.owner, bombProbability)
    if (highBombSuspicion) {
      bonus += 10 + bombProbability * 25
      if (campHideRisk) bonus += 8
    } else {
      bonus -= bombProbability * 18
    }
    bonus -= estimate.bigProbability * 22
    const otherProbability = Math.max(0, 1 - mineProbability - bombProbability)
    bonus -= otherProbability * 6
    if (mineProbability < 0.12) bonus -= 4
    // 只剩一名工兵且敌方还有地雷时，不轻易拿最后工兵赌低概率目标；
    // 但高疑似炸弹仍可主动引爆，避免炸弹进营或威胁大子
    if (
      lastEngineerNeeded &&
      mineProbability < 0.35 &&
      !highBombSuspicion
    ) {
      bonus -= 12
    }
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

/**
 * 全程生效的进攻目标推进：向敌方军旗候选 / 已亮军旗靠近，建立邻位威胁。
 * 连续无吃子达到 `PROGRESS_PRESSURE_START` 后，权重逐步提高到最多 2 倍，
 * 避免中后盘长时间没有吃子时只做安全调动而与对手互相绕圈。
 */
export const offenseObjectiveBonus = (
  game: GameState,
  seat: Seat,
  move: Move,
  belief: BeliefModel,
): number => {
  const attacker = game.board[move.from]
  if (!attacker || attacker.owner !== seat) return 0
  if (attacker.type === 'flag' || attacker.type === 'mine') return 0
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
  const stalled = Math.max(0, game.noCaptureMoves - PROGRESS_PRESSURE_START)
  const pressure =
    1 + Math.min(1, stalled / Math.max(1, PROGRESS_PRESSURE_FULL - PROGRESS_PRESSURE_START))
  return clamp(best * pressure, 0, 6)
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
  if (consecutiveQuiet >= 1 && !advancesTowardEnemyFlag(game, seat, move, belief)) {
    penalty += Math.min(3, consecutiveQuiet) * (isEngineer ? 5 : 3)
  }

  return penalty === 0 ? 0 : -penalty
}
