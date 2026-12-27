import { homeNodeId, nodesById, railNodeIds, roadAdjacency } from './board.ts'
import { isEndgame } from './aiEndgame.ts'
import { resolveTuning, type AiTuning, type KnowledgeCategory, type KnowledgeRuleMeta } from './aiTuning.ts'
import type { BoardNode, GameState, Move, MoveRecord, Piece, Seat } from './types.ts'

// 开局库作用范围：总步数前 24 步（约每家 6 步）
export const OPENING_PLIES = 24

const forwardDelta = (fromRow: number, toRow: number): number =>
  Math.max(-1, Math.min(1, toRow - fromRow))

export interface OpeningContext {
  game: GameState
  seat: Seat
  move: Move
  attacker: Piece
  from: BoardNode
  to: BoardNode
  fromHome: boolean
  toHome: boolean
  early: boolean
  mid: boolean
  flagNodes: string[]
  guardsFlag: boolean
  staysNearFlag: boolean
  moveDelta: number
  // 己方大子列分布：负值偏左翼，正值偏右翼，接近 0 偏中路
  wingBias: number
  // 本座位上一步是否也是移动这枚棋子（轮转制需要读本座位历史，不能只看全场 record）
  repeatedPiece: boolean
}

export interface OpeningRule extends KnowledgeRuleMeta {
  phase: 'opening'
  bonus: (context: OpeningContext) => number
}

const BIG_PIECES = new Set(['commander', 'armyCommander', 'divisionCommander'])
const SMALL_PIECES = new Set(['companyCommander', 'platoonCommander', 'battalionCommander'])

// 每个规则分组在开局阶段的单侧贡献上限，避免同类规则叠加过度
const OPENING_CATEGORY_CAPS: Record<KnowledgeCategory, number> = {
  attack: 3,
  defense: 2,
  mobility: 3,
  coordination: 2,
  tempo: 2,
  conversion: 2,
}

// 规则型开局知识库：每条规则只读取公开棋盘信息，返回有限偏好分
export const OPENING_RULES: OpeningRule[] = [
  {
    id: 'flagGuard',
    description: '开局阶段不轻易把守卫棋子调离己方军旗邻位',
    category: 'defense',
    phase: 'opening',
    weight: 1,
    bonus: ({ guardsFlag, staysNearFlag }) => (guardsFlag && !staysNearFlag ? -1.2 : 0),
  },
  {
    id: 'flagNeighborReinforce',
    description: '开局阶段把棋子调到己方军旗邻位补防',
    category: 'defense',
    phase: 'opening',
    weight: 1,
    bonus: ({ staysNearFlag, guardsFlag }) => (staysNearFlag && !guardsFlag ? 0.45 : 0),
  },
  {
    id: 'campControl',
    description: '行营是开局阶段的优质落点，但工兵不因此无目的扎堆',
    category: 'mobility',
    phase: 'opening',
    weight: 1,
    bonus: ({ to, attacker }) =>
      to.kind === 'camp' ? (attacker.type === 'engineer' ? 0.35 : 1.4) : 0,
  },
  {
    id: 'centerControl',
    description: '中央节点便于向四家机动，开局小幅鼓励占位',
    category: 'mobility',
    phase: 'opening',
    weight: 1,
    bonus: ({ to, attacker }) =>
      to.kind === 'center' ? (attacker.type === 'engineer' ? 0.15 : 0.8) : 0,
  },
  {
    id: 'railMobility',
    description: '铁路机动力：保留少量机动偏好，不再让工兵为了上铁路而反复绕行',
    category: 'mobility',
    phase: 'opening',
    weight: 1,
    bonus: ({ to, attacker }) => {
      if (!railNodeIds.has(to.id)) return 0
      if (attacker.type === 'engineer') return 0.15
      if (attacker.type === 'commander') return 0.8
      return 0.5
    },
  },
  {
    id: 'engineerDeploy',
    description: '后备工兵只保留少量接上铁路网的启动偏好',
    category: 'mobility',
    phase: 'opening',
    weight: 1,
    bonus: ({ attacker, fromHome, from, move }) =>
      attacker.type === 'engineer' && fromHome && from.r <= 1 && railNodeIds.has(move.to)
        ? 0.2
        : 0,
  },
  {
    id: 'advanceFront',
    description: '鼓励己方阵地内向前场发展，避免开局回撤',
    category: 'tempo',
    phase: 'opening',
    weight: 1,
    bonus: ({ fromHome, toHome, moveDelta, from, to }) => {
      if (!fromHome || !toHome) return 0
      let value = moveDelta * 0.6
      if (from.r <= 1 && to.r >= 4) value += 0.6
      return value
    },
  },
  {
    id: 'commanderMobility',
    description: '司令开局优先占行营 / 中央保持机动',
    category: 'attack',
    phase: 'opening',
    weight: 1,
    bonus: ({ attacker, to }) => {
      if (attacker.type !== 'commander') return 0
      if (to.kind === 'camp') return 0.6
      if (to.kind === 'center') return 0.8
      return 0
    },
  },
  {
    id: 'bombConceal',
    description: '炸弹开局不宜过早暴露',
    category: 'defense',
    phase: 'opening',
    weight: 1,
    bonus: ({ early, attacker, fromHome, from }) =>
      early && attacker.type === 'bomb' && fromHome && from.r <= 2 ? -0.8 : 0,
  },
  {
    id: 'repeatMove',
    description: '避免同一枚棋子连续来回移动，工兵无目的绕行惩罚更重',
    category: 'tempo',
    phase: 'opening',
    weight: 1,
    bonus: ({ repeatedPiece, attacker }) =>
      repeatedPiece ? (attacker.type === 'engineer' ? -1.4 : -0.6) : 0,
  },
  {
    id: 'bigPieceRhythm',
    description: '开局鼓励大子向前压迫，避免从一线直接后撤',
    category: 'attack',
    phase: 'opening',
    weight: 1,
    bonus: ({ attacker, fromHome, toHome, from, moveDelta }) => {
      if (!BIG_PIECES.has(attacker.type)) return 0
      if (fromHome && toHome && moveDelta > 0) return 0.6
      if (fromHome && toHome && from.r >= 3 && moveDelta < 0) return -0.5
      return 0
    },
  },
  {
    id: 'engineerRailChain',
    description: '工兵沿铁路连续机动或进入行营待机，只保留很小的机动偏好',
    category: 'mobility',
    phase: 'opening',
    weight: 1,
    bonus: ({ attacker, from, to }) => {
      if (attacker.type !== 'engineer') return 0
      let value = 0
      if (railNodeIds.has(from.id) && railNodeIds.has(to.id)) value += 0.15
      if (to.kind === 'camp') value += 0.1
      return value
    },
  },
  {
    id: 'engineerCenter',
    description: '工兵开局进入中央节点只保留很小偏好',
    category: 'mobility',
    phase: 'opening',
    weight: 1,
    bonus: ({ attacker, to }) =>
      attacker.type === 'engineer' && to.kind === 'center' ? 0.1 : 0,
  },
  {
    id: 'smallPieceScreen',
    description: '小棋开局占行营或向前场展开，承担探路与掩护',
    category: 'coordination',
    phase: 'opening',
    weight: 1,
    bonus: ({ attacker, toHome, moveDelta, to }) => {
      if (!SMALL_PIECES.has(attacker.type)) return 0
      let value = 0
      if (to.kind === 'camp') value += 0.6
      if (toHome && moveDelta > 0) value += 0.35
      return value
    },
  },
  {
    id: 'bombSupport',
    description: '炸弹开局移动到己方大子身后形成配合',
    category: 'coordination',
    phase: 'opening',
    weight: 1,
    bonus: ({ game, seat, attacker, to, fromHome }) => {
      if (attacker.type !== 'bomb' || !fromHome || to.r > 4) return 0
      const frontNodeId = homeNodeId(seat, to.r + 1, to.c)
      const front = game.board[frontNodeId]
      if (!front || front.owner !== seat) return 0
      return BIG_PIECES.has(front.type) ? 0.7 : 0
    },
  },
  {
    id: 'crossingTempo',
    description: '开局中段鼓励向对手半场施压，积累进攻节奏',
    category: 'attack',
    phase: 'opening',
    weight: 1,
    bonus: ({ mid, to, seat }) => (mid && to.seat !== null && to.seat !== seat ? 0.5 : 0),
  },
  {
    id: 'midBigPush',
    description: '开局中段大子越过中央向对手半场推进',
    category: 'attack',
    phase: 'opening',
    weight: 1,
    bonus: ({ mid, attacker, to, seat }) =>
      mid &&
      BIG_PIECES.has(attacker.type) &&
      to.seat !== null &&
      to.seat !== seat
        ? 0.5
        : 0,
  },
  {
    id: 'formationWingPlan',
    description: '开局优先在本方大子聚集的侧翼展开，保持阵型与走法一致',
    category: 'coordination',
    phase: 'opening',
    weight: 1,
    bonus: ({ wingBias, fromHome, toHome, moveDelta, to }) => {
      if (!fromHome || !toHome || moveDelta < 0) return 0
      if (Math.abs(wingBias) < 0.35) return to.c === 2 ? 0.25 : 0
      const side = to.c <= 1 ? -1 : to.c >= 3 ? 1 : 0
      return side === Math.sign(wingBias) ? 0.4 : 0
    },
  },
]

export const buildOpeningContext = (
  game: GameState,
  seat: Seat,
  move: Move,
  records?: readonly MoveRecord[],
): OpeningContext | null => {
  const attacker = game.board[move.from]
  const from = nodesById[move.from]
  const to = nodesById[move.to]
  if (!attacker || attacker.owner !== seat || !from || !to) return null
  let lastOwnPieceId: string | null = null
  if (records && records.length > 0) {
    let latestIndex = -1
    for (const record of records) {
      if (record.seat !== seat || record.index < latestIndex) continue
      latestIndex = record.index
      lastOwnPieceId = record.pieceId
    }
  } else if (game.record?.seat === seat) {
    lastOwnPieceId = game.record.pieceId
  }
  const flagNodes = Object.entries(game.board)
    .filter(([, piece]) => piece?.owner === seat && piece.type === 'flag')
    .map(([nodeId]) => nodeId)
  let wingSum = 0
  let wingCount = 0
  for (const [nodeId, piece] of Object.entries(game.board)) {
    if (!piece || piece.owner !== seat || !BIG_PIECES.has(piece.type)) continue
    const node = nodesById[nodeId]
    if (!node) continue
    wingSum += node.c - 2
    wingCount += 1
  }
  const wingBias = wingCount > 0 ? wingSum / wingCount : 0
  return {
    game,
    seat,
    move,
    attacker,
    from,
    to,
    fromHome: from.seat === seat,
    toHome: to.seat === seat,
    early: game.moveCount < 8,
    mid: game.moveCount >= 8 && game.moveCount < 17,
    flagNodes,
    guardsFlag: flagNodes.some((nodeId) => roadAdjacency[nodeId]?.includes(move.from)),
    staysNearFlag: flagNodes.some((nodeId) => roadAdjacency[nodeId]?.includes(move.to)),
    moveDelta: forwardDelta(from.r, to.r),
    wingBias,
    repeatedPiece: lastOwnPieceId === attacker.id,
  }
}

/**
 * 规则型开局库：根据棋子类型、行营 / 中央 / 铁路、前后场移动和军旗保护，
 * 给非吃子着法增加一个较小的开局偏好分。同类规则先按分组封顶，再加总并截断，
 * 避免规则叠加或权重调参导致偏好压过战术评估。
 */
export const openingBonus = (
  game: GameState,
  seat: Seat,
  move: Move,
  tuningOverrides?: Partial<AiTuning>,
  records?: readonly MoveRecord[],
): number => {
  if (game.moveCount >= OPENING_PLIES) return 0
  // 残局不参与开局偏好
  if (isEndgame(game, tuningOverrides)) return 0
  // 吃子交给战术评估处理，开局库不干预
  if (game.board[move.to]) return 0
  const context = buildOpeningContext(game, seat, move, records)
  if (!context) return 0

  const tuning = resolveTuning(tuningOverrides)
  const totals = new Map<KnowledgeCategory, number>()
  for (const rule of OPENING_RULES) {
    const value = rule.bonus(context) * rule.weight
    if (value === 0) continue
    totals.set(rule.category, (totals.get(rule.category) ?? 0) + value)
  }
  let bonus = 0
  for (const [category, value] of totals) {
    const cap = OPENING_CATEGORY_CAPS[category]
    bonus += Math.max(-cap, Math.min(cap, value))
  }
  return Math.max(-3, Math.min(4, bonus * tuning.openingWeight))
}
