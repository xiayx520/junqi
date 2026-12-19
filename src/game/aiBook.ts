import { homeNodeId, nodesById, railNodeIds, roadAdjacency } from './board.ts'
import { isEndgame } from './aiEndgame.ts'
import type { BoardNode, GameState, Move, Piece, Seat } from './types.ts'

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
}

export interface OpeningRule {
  id: string
  description: string
  bonus: (context: OpeningContext) => number
}

const BIG_PIECES = new Set(['commander', 'armyCommander', 'divisionCommander'])
const SMALL_PIECES = new Set(['companyCommander', 'platoonCommander', 'battalionCommander'])

// 规则型开局知识库：每条规则只读取公开棋盘信息，返回有限偏好分
export const OPENING_RULES: OpeningRule[] = [
  {
    id: 'flagGuard',
    description: '开局阶段不轻易把守卫棋子调离己方军旗邻位',
    bonus: ({ guardsFlag, staysNearFlag }) => (guardsFlag && !staysNearFlag ? -1.2 : 0),
  },
  {
    id: 'campControl',
    description: '行营是开局阶段的优质落点',
    bonus: ({ to }) => (to.kind === 'camp' ? 1.8 : 0),
  },
  {
    id: 'centerControl',
    description: '中央节点便于向四家机动，开局小幅鼓励占位',
    bonus: ({ to }) => (to.kind === 'center' ? 0.8 : 0),
  },
  {
    id: 'railMobility',
    description: '铁路机动力：工兵收益最大，司令次之',
    bonus: ({ to, attacker }) => {
      if (!railNodeIds.has(to.id)) return 0
      if (attacker.type === 'engineer') return 2.2
      if (attacker.type === 'commander') return 0.8
      return 0.5
    },
  },
  {
    id: 'engineerDeploy',
    description: '后备工兵开局尽快接上铁路网',
    bonus: ({ attacker, fromHome, from, move }) =>
      attacker.type === 'engineer' && fromHome && from.r <= 1 && railNodeIds.has(move.to)
        ? 1.2
        : 0,
  },
  {
    id: 'advanceFront',
    description: '鼓励己方阵地内向前场发展，避免开局回撤',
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
    bonus: ({ early, attacker, fromHome, from }) =>
      early && attacker.type === 'bomb' && fromHome && from.r <= 2 ? -0.8 : 0,
  },
  {
    id: 'repeatMove',
    description: '避免同一枚棋子连续来回移动',
    bonus: ({ game, attacker }) => (game.record?.pieceId === attacker.id ? -0.6 : 0),
  },
  {
    id: 'bigPieceRhythm',
    description: '开局鼓励大子向前压迫，避免从一线直接后撤',
    bonus: ({ attacker, fromHome, toHome, from, moveDelta }) => {
      if (!BIG_PIECES.has(attacker.type)) return 0
      if (fromHome && toHome && moveDelta > 0) return 0.6
      if (fromHome && toHome && from.r >= 3 && moveDelta < 0) return -0.5
      return 0
    },
  },
  {
    id: 'engineerRailChain',
    description: '工兵沿铁路连续机动或进入行营待机',
    bonus: ({ attacker, from, to }) => {
      if (attacker.type !== 'engineer') return 0
      let value = 0
      if (railNodeIds.has(from.id) && railNodeIds.has(to.id)) value += 0.7
      if (to.kind === 'camp') value += 0.5
      return value
    },
  },
  {
    id: 'smallPieceScreen',
    description: '小棋开局占行营或向前场展开，承担探路与掩护',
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
    bonus: ({ mid, to, seat }) => (mid && to.seat !== null && to.seat !== seat ? 0.5 : 0),
  },
]

export const buildOpeningContext = (
  game: GameState,
  seat: Seat,
  move: Move,
): OpeningContext | null => {
  const attacker = game.board[move.from]
  const from = nodesById[move.from]
  const to = nodesById[move.to]
  if (!attacker || attacker.owner !== seat || !from || !to) return null
  const flagNodes = Object.entries(game.board)
    .filter(([, piece]) => piece?.owner === seat && piece.type === 'flag')
    .map(([nodeId]) => nodeId)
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
  }
}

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
  const context = buildOpeningContext(game, seat, move)
  if (!context) return 0
  let bonus = 0
  for (const rule of OPENING_RULES) bonus += rule.bonus(context)
  return Math.max(-3, Math.min(4, bonus))
}
