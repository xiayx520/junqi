import { PIECE_VALUE } from './aiEval.ts'
import { resolveCombat } from './engine.ts'
import { getAllLegalMoves } from './moves.ts'
import { teamOf } from './pieces.ts'
import type { Board, GameState, Move, PieceType, Seat, Team } from './types.ts'

const COMMANDER_DEATH_PENALTY = 24
// 自己军旗被夺 / 炸毁视为致命威胁；队友军旗被夺同样需要高度重视
const OWN_FLAG_LOSS = 100_000
const ALLY_FLAG_LOSS = 30_000
// 没有反吃手段时，按被吃棋子价值的该比例估算损失
const NO_RECAPTURE_LOSS = 0.85

export interface Threat {
  attacker: string
  attackerType: PieceType
  target: string
  targetType: PieceType
  targetOwner: Seat
  loss: number
  flag: boolean
}

export interface ThreatReport {
  // 综合防守损失：最严重威胁 + 次严重威胁的折价，体现“双重威胁 / 分兵”
  loss: number
  // 军旗类威胁的损失，便于单独判断
  flagLoss: number
  threats: Threat[]
  worst: Threat | null
}

const teamOfSeat = (game: GameState, seat: Seat): Team =>
  game.teams?.[seat] ?? teamOf(seat)

/**
 * 完整威胁图（即时威胁）：
 * - 枚举所有对手在当前局面下的吃子着法；
 * - 对被吃的己方 / 队友棋子，计算“被吃后能否反吃”的交换净值；
 * - 识别军旗、司令、双重威胁与分兵攻击；
 * - 只使用调用方传入的棋盘（通常是暗子信念抽样后的完整局面）。
 */
export const analyzeThreats = (
  game: GameState,
  seat: Seat,
  board: Board,
  options: { excludeTarget?: string } = {},
): ThreatReport => {
  const team = teamOfSeat(game, seat)
  const allies = ([0, 1, 2, 3] as Seat[]).filter(
    (item) => !game.eliminated[item] && teamOfSeat(game, item) === team,
  )
  const enemies = ([0, 1, 2, 3] as Seat[]).filter(
    (item) => !game.eliminated[item] && teamOfSeat(game, item) !== team,
  )
  const state: GameState = { ...game, board }
  const recaptureCache = new Map<string, Move[]>()

  // 目标格当前被己方棋子占着，直接生成合法着法不会包含“反吃目标格”。
  // 临时清空目标格，再枚举己方 / 队友能走到该格的棋子。
  const recapturesFor = (target: string): Move[] => {
    const cached = recaptureCache.get(target)
    if (cached) return cached
    const clearedBoard: Board = { ...board, [target]: null }
    const clearedState: GameState = { ...game, board: clearedBoard }
    const moves: Move[] = []
    for (const ally of allies) {
      for (const move of getAllLegalMoves(clearedState, ally)) {
        if (move.to === target) moves.push(move)
      }
    }
    recaptureCache.set(target, moves)
    return moves
  }

  const threats: Threat[] = []
  for (const enemy of enemies) {
    for (const move of getAllLegalMoves(state, enemy)) {
      if (options.excludeTarget === move.to) continue
      const target = board[move.to]
      if (!target || teamOfSeat(game, target.owner) !== team) continue
      const attacker = board[move.from]
      if (!attacker) continue

      const result = resolveCombat(attacker, target)
      if (result.outcome === 'defenderWins') continue

      let loss = 0
      let flag = false
      if (target.type === 'flag') {
        // 军旗被吃或被炸弹炸毁都视为致命威胁
        flag = true
        loss = target.owner === seat ? OWN_FLAG_LOSS : ALLY_FLAG_LOSS
      } else if (result.outcome === 'bothDie') {
        loss = Math.max(0, PIECE_VALUE[target.type] - PIECE_VALUE[attacker.type])
      } else if (result.outcome === 'attackerWins') {
        let bestLoss = PIECE_VALUE[target.type] * NO_RECAPTURE_LOSS
        for (const recapture of recapturesFor(move.to)) {
          const recapturer = board[recapture.from]
          if (!recapturer) continue
          const recaptureResult = resolveCombat(recapturer, attacker)
          if (recaptureResult.outcome === 'attackerWins') {
            // 反吃成功：我方损失目标，换掉对方进攻棋子
            bestLoss = Math.min(
              bestLoss,
              Math.max(0, PIECE_VALUE[target.type] - PIECE_VALUE[attacker.type]),
            )
          } else if (recaptureResult.outcome === 'bothDie') {
            // 反吃同归于尽：目标、反吃棋子都损失，换掉对方进攻棋子
            bestLoss = Math.min(
              bestLoss,
              Math.max(
                0,
                PIECE_VALUE[target.type] +
                  PIECE_VALUE[recapturer.type] -
                  PIECE_VALUE[attacker.type],
              ),
            )
          }
        }
        loss = bestLoss
      }

      if (target.type === 'commander') loss += COMMANDER_DEATH_PENALTY
      if (loss > 0 || flag) {
        threats.push({
          attacker: move.from,
          attackerType: attacker.type,
          target: move.to,
          targetType: target.type,
          targetOwner: target.owner,
          loss,
          flag,
        })
      }
    }
  }

  // 同一颗敌方棋子一回合只能吃一个目标，按进攻棋子去重；
  // 保留最严重的三条威胁，后两条折价体现“顾此失彼”的风险。
  threats.sort((a, b) => b.loss - a.loss)
  const picked: Threat[] = []
  const usedAttackers = new Set<string>()
  const usedTargets = new Set<string>()
  for (const threat of threats) {
    // 同一颗进攻棋子只能吃一个目标；同一个目标也只需要计算一次最严重威胁
    if (usedAttackers.has(threat.attacker) || usedTargets.has(threat.target)) continue
    usedAttackers.add(threat.attacker)
    usedTargets.add(threat.target)
    picked.push(threat)
    if (picked.length >= 3) break
  }

  const weights = [1, 0.35, 0.15]
  const loss = picked.reduce(
    (sum, threat, index) => sum + threat.loss * weights[index],
    0,
  )
  const flagLoss = picked.reduce(
    (max, threat) => (threat.flag ? Math.max(max, threat.loss) : max),
    0,
  )
  return { loss, flagLoss, threats: picked, worst: picked[0] ?? null }
}
