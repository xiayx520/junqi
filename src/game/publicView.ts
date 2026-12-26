import { PIECE_DEFS } from './pieces.ts'
import { canSeePiece } from './view.ts'
import type {
  Board,
  MoveRecord,
  PieceType,
  Seat,
  Team,
  VisibilityMode,
} from './types'

export interface BattleResultContext {
  viewerSeat: Seat | null
  visibility: VisibilityMode
  revealedFlags: Record<Seat, boolean>
  eliminated?: Record<Seat, boolean>
  teams?: Record<Seat, Team>
  publicOnly?: boolean
}

export type BattleResultTone = 'capture' | 'mutual' | 'mine' | 'flag' | 'attackerLose'

export interface BattleResult {
  key: string
  tone: BattleResultTone
  title: string
  detail?: string
  ruleHint?: string
  targetNode: string
}

const HIDDEN_LABEL = '对方棋子'

const canSee = (type: PieceType, owner: Seat, ctx: BattleResultContext): boolean =>
  canSeePiece(
    { id: 'battle-result', type, owner },
    ctx.viewerSeat,
    ctx.visibility,
    ctx.revealedFlags,
    {
      eliminated: ctx.eliminated,
      teams: ctx.teams,
      publicOnly: ctx.publicOnly,
    },
  )

const pieceLabel = (
  type: PieceType | null | undefined,
  owner: Seat | null | undefined,
  ctx: BattleResultContext,
): string => {
  if (!type || owner === null || owner === undefined) return HIDDEN_LABEL
  return canSee(type, owner, ctx) ? PIECE_DEFS[type].name : HIDDEN_LABEL
}

// 把棋种可见性判断集中在这里：结果卡只允许展示当前视角可见的棋种，
// 不可见时统一叫“对方棋子”，避免通过战斗结果泄露暗子。
export const buildBattleResult = (
  record: MoveRecord,
  boardAfter: Board,
  ctx: BattleResultContext,
): BattleResult | null => {
  if (record.outcome === 'move') return null

  const attackerType = record.pieceType
  const attackerOwner = record.seat
  const attackerVisible = canSee(attackerType, attackerOwner, ctx)
  const attackerLabel = attackerVisible ? PIECE_DEFS[attackerType].name : HIDDEN_LABEL

  const defenderType = record.capturedType
  const defenderOwner = record.capturedOwner
  const defenderVisible =
    defenderType !== null &&
    defenderOwner !== null &&
    canSee(defenderType, defenderOwner, ctx)
  const defenderLabel =
    defenderVisible && defenderType !== null
      ? PIECE_DEFS[defenderType].name
      : HIDDEN_LABEL

  const base = {
    key: `battle-${record.index}-${record.seat}-${record.to}-${record.outcome}`,
    targetNode: record.to,
    ...(record.commanderDown ? { detail: '司令阵亡，军旗公开' } : {}),
  }

  switch (record.outcome) {
    case 'attackerWins': {
      if (
        attackerVisible &&
        defenderVisible &&
        attackerType === 'engineer' &&
        defenderType === 'mine'
      ) {
        return {
          ...base,
          tone: 'mine',
          title: '工兵成功排雷',
          ruleHint: '工兵可排除地雷',
        }
      }
      return {
        ...base,
        tone: 'capture',
        title: `${attackerLabel} 胜 ${defenderLabel}`,
        ...(defenderVisible && defenderType === 'mine'
          ? { ruleHint: '只有工兵能排除地雷' }
          : {}),
      }
    }
    case 'defenderWins': {
      // 防守方获胜时不会写入 capturedType，需要从走子后的棋盘取仍在原位的防守方棋子
      const defender = boardAfter[record.to] ?? null
      const defType = defender?.type ?? null
      const defOwner = defender?.owner ?? null
      const defVisible =
        defType !== null && defOwner !== null && canSee(defType, defOwner, ctx)
      const defLabel = pieceLabel(defType, defOwner, ctx)
      return {
        ...base,
        tone: 'attackerLose',
        title: `${defLabel} 胜 ${attackerLabel}`,
        ...(defVisible && defType === 'mine'
          ? { ruleHint: '只有工兵能排除地雷' }
          : {}),
      }
    }
    case 'bothDie': {
      const attackerIsBomb = attackerVisible && attackerType === 'bomb'
      const defenderIsBomb = defenderVisible && defenderType === 'bomb'
      let title: string
      if (attackerIsBomb) title = `炸弹与${defenderLabel}同归于尽`
      else if (defenderIsBomb) title = `${attackerLabel}与炸弹同归于尽`
      else title = `${attackerLabel}与${defenderLabel}同归于尽`
      return {
        ...base,
        tone: 'mutual',
        title,
        ...(attackerIsBomb || defenderIsBomb
          ? { ruleHint: '炸弹与任意棋子同归于尽' }
          : {}),
      }
    }
    case 'flagCaptured':
      return {
        ...base,
        tone: 'flag',
        title: `${attackerLabel} 夺得军旗`,
        ruleHint: '夺得军旗即获胜',
      }
  }
  return null
}