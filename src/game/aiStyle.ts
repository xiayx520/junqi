import { nodesById, railIncidence, railNodeIds } from './board.ts'
import { PIECE_VALUE } from './aiEval.ts'
import { teamOf } from './pieces.ts'
import type { GameState, Move, MoveRecord, Seat, Team } from './types.ts'

export interface OpponentStyle {
  // 0..1：越高越喜欢向前压、进入我方半场
  aggression: number
  // 0..1：越高越偏向在自己半场调动
  defense: number
  // 0..1：吃子 / 交战频率
  capturePressure: number
  // 0..1：铁路长距离机动频率
  railActivity: number
  // 0..1：同归于尽频率，近似炸弹倾向
  bombTendency: number
  moves: number
  battles: number
}

export interface StyleModel {
  seats: Map<Seat, OpponentStyle>
  // 所有对手按走子数加权的整体风格
  team: OpponentStyle
}

const emptyStyle = (): OpponentStyle => ({
  aggression: 0,
  defense: 0,
  capturePressure: 0,
  railActivity: 0,
  bombTendency: 0,
  moves: 0,
  battles: 0,
})

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value))

const teamOfSeat = (game: GameState, seat: Seat): Team =>
  game.teams?.[seat] ?? teamOf(seat)

const mergeStyles = (styles: OpponentStyle[]): OpponentStyle => {
  const totalMoves = styles.reduce((sum, item) => sum + item.moves, 0)
  if (totalMoves <= 0) return emptyStyle()
  const merged = emptyStyle()
  merged.moves = totalMoves
  for (const item of styles) {
    const weight = item.moves / totalMoves
    merged.aggression += item.aggression * weight
    merged.defense += item.defense * weight
    merged.capturePressure += item.capturePressure * weight
    merged.railActivity += item.railActivity * weight
    merged.bombTendency += item.bombTendency * weight
    merged.battles += item.battles
  }
  return merged
}

/**
 * 从公开战报推断每个对手的风格。
 * 只使用走子位置、交战结果与吃子归属，不读取暗子真实棋种。
 */
export const analyzeOpponentStyles = (
  game: GameState,
  seat: Seat,
  records: MoveRecord[],
): StyleModel => {
  const ourTeam = teamOfSeat(game, seat)
  const enemySeats = ([0, 1, 2, 3] as Seat[]).filter(
    (item) => !game.eliminated[item] && teamOfSeat(game, item) !== ourTeam,
  )
  const styles = new Map<Seat, OpponentStyle>()

  for (const enemy of enemySeats) {
    let moves = 0
    let forwardMoves = 0
    let homeMoves = 0
    let captures = 0
    let battles = 0
    let bothDie = 0
    let railMoves = 0

    for (const record of records) {
      if (record.seat !== enemy) continue
      const from = nodesById[record.from]
      const to = nodesById[record.to]
      moves += 1
      if (from && to) {
        const toOurHome = to.seat !== null && teamOfSeat(game, to.seat) === ourTeam
        const forwardInHome =
          to.seat === enemy && from.seat === enemy && to.r > from.r
        if (toOurHome || forwardInHome) forwardMoves += 1
        if (to.seat === enemy) homeMoves += 1
        if (
          (railIncidence[from.id]?.length ?? 0) > 0 &&
          (railIncidence[to.id]?.length ?? 0) > 0
        ) {
          railMoves += 1
        }
      }
      if (record.outcome !== 'move') {
        battles += 1
        if (record.outcome === 'bothDie') bothDie += 1
        if (
          record.capturedOwner !== null &&
          teamOfSeat(game, record.capturedOwner) === ourTeam
        ) {
          captures += 1
        }
      }
    }

    const safeMoves = Math.max(1, moves)
    styles.set(enemy, {
      aggression: clamp01((forwardMoves / safeMoves) * 0.7 + (captures / safeMoves) * 0.6),
      defense: clamp01(homeMoves / safeMoves),
      capturePressure: clamp01((captures / safeMoves) * 2),
      railActivity: clamp01((railMoves / safeMoves) * 2),
      bombTendency: clamp01(bothDie / Math.max(1, battles)),
      moves,
      battles,
    })
  }

  return {
    seats: styles,
    team: mergeStyles([...styles.values()]),
  }
}

/**
 * 根据对手风格给根着法加很小的倾向分：
 * - 对手爱进攻：回防、保护大棋加分，大棋贸然深入扣分；
 * - 对手偏稳：不拿工兵 / 小棋去撞防线，保留工兵排雷，
 *   改用师旅团等中坚棋子逐步压缩空间；
 * - 对手炸弹倾向高：司令 / 军长少在争夺区停留。
 */
export const styleAdjustment = (
  game: GameState,
  seat: Seat,
  move: Move,
  style: OpponentStyle | undefined,
): number => {
  if (!style || style.moves <= 0) return 0
  const attacker = game.board[move.from]
  if (!attacker) return 0
  const from = nodesById[move.from]
  const to = nodesById[move.to]
  if (!from || !to) return 0

  const ourTeam = teamOfSeat(game, seat)
  const value = PIECE_VALUE[attacker.type]
  const toOurHome = to.seat === seat
  const toEnemyHome =
    to.seat !== null && teamOfSeat(game, to.seat) !== ourTeam
  const toCenter = to.seat === null
  let score = 0

  if (style.aggression > 0.55) {
    // 对手爱进攻：退守己方半场、保护大棋更稳
    if (toOurHome && from.seat !== seat) score += 3 * style.aggression
    if (toOurHome && value >= 50) score += 1.5 * style.aggression
    // 大棋贸然深入敌境容易被针对
    if (toEnemyHome && value >= 50) score -= 2.5 * style.aggression
  } else if (style.defense > 0.55 || style.aggression < 0.3) {
    // 对手收缩防守：工兵是排雷 / 炸疑似炸弹的资源，小棋也啃不动防线。
    // 不鼓励拿工兵和小棋去空点探路，改用师旅团等中坚棋子稳步压迫。
    const emptyTarget = !game.board[move.to]
    if (attacker.type === 'engineer') {
      // 工兵进入敌方半场 / 中心的空点属于探路，严厉扣分；攻击目标仍交给战术评估
      if ((toEnemyHome || toCenter) && emptyTarget) score -= 4
      if (toOurHome) score += 1.2
      if (toOurHome && railNodeIds.has(move.to)) score += 0.8
    } else if (value <= 20) {
      if ((toEnemyHome || toCenter) && emptyTarget) score -= 2.2
    } else if (
      attacker.type === 'divisionCommander' ||
      attacker.type === 'brigadeCommander' ||
      attacker.type === 'regimentCommander'
    ) {
      if (toEnemyHome || toCenter) score += 1.2
    }
  }

  if (style.bombTendency > 0.35) {
    if (
      (attacker.type === 'commander' || attacker.type === 'armyCommander') &&
      (toEnemyHome || toCenter)
    ) {
      score -= 2.5 * style.bombTendency
    }
  }

  return Math.max(-5, Math.min(5, score))
}
