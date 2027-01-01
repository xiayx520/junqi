import { teamOf } from './pieces.ts'
import { buildBattleResult } from './publicView.ts'
import { isParticipantSeat } from './relations.ts'
import { canSeePiece } from './view.ts'
import type { GameState, MoveRecord, Seat, Team, VisibilityMode } from './types.ts'

export type AvatarEmotion = 'idle' | 'thinking' | 'proud' | 'tense' | 'victory' | 'defeat'

export interface EmotionHandoff {
  seat: Seat
  kind: 'setup' | 'play'
}

export interface SeatEmotionInput {
  stage: 'setup' | 'play' | 'end'
  game: GameState | null
  handoff: EmotionHandoff | null
  replayIndex: number | null
  viewerSeat: Seat | null
  visibility: VisibilityMode
  eliminated?: Record<Seat, boolean>
  teams?: Record<Seat, Team>
  lastMoveRecord?: MoveRecord | null
  publicOnly?: boolean
}

export interface SeatEmotion {
  emotion: AvatarEmotion
  // 去掉短暂“得意”后的基础情绪，供 1500ms 计时结束后回落
  baseEmotion: AvatarEmotion
  proudKey: string | null
}

const SEATS: Seat[] = [0, 1, 2, 3]

const idleMap = (): Record<Seat, SeatEmotion> => ({
  0: { emotion: 'idle', baseEmotion: 'idle', proudKey: null },
  1: { emotion: 'idle', baseEmotion: 'idle', proudKey: null },
  2: { emotion: 'idle', baseEmotion: 'idle', proudKey: null },
  3: { emotion: 'idle', baseEmotion: 'idle', proudKey: null },
})

const proudKeyFor = (record: MoveRecord): string =>
  `proud-${record.index}-${record.seat}-${record.to}-${record.outcome}-${record.pieceId}`

// 只由当前视角的公开事件推导四名角色的情绪，不在状态层保留任何暗子信息。
// 优先级：胜利/失败 > 紧张 > 得意（短暂） > 思考 > 常态。
export const deriveSeatEmotions = (input: SeatEmotionInput): Record<Seat, SeatEmotion> => {
  const { stage, game, handoff, replayIndex, viewerSeat, visibility } = input
  const result = idleMap()
  if (!game || stage === 'setup' || replayIndex !== null) return result

  const teams = input.teams ?? game.teams
  const eliminated = input.eliminated ?? game.eliminated
  const revealedFlags = game.revealedFlags
  const teamOfSeat = (seat: Seat): Team => teams?.[seat] ?? teamOf(seat)

  if (stage === 'end') {
    const winner = game.winner
    if (winner === null || winner === 'draw') return result
    for (const seat of SEATS) {
      const emotion: AvatarEmotion = teamOfSeat(seat) === winner ? 'victory' : 'defeat'
      result[seat] = { emotion, baseEmotion: emotion, proudKey: null }
    }
    return result
  }

  if (stage !== 'play' || game.winner !== null) return result

  const live = handoff === null
  const record = input.lastMoveRecord !== undefined ? input.lastMoveRecord : game.record
  const publicOnly = input.publicOnly ?? false
  const visibilityContext = { eliminated, teams, publicOnly }
  const battleContext = {
    viewerSeat,
    visibility,
    revealedFlags,
    eliminated,
    teams,
    participants: game.participants,
    publicOnly,
  }

  const visibleCapture = (seat: Seat): string | null => {
    if (!live || !record || record.seat !== seat) return null
    if (record.outcome !== 'attackerWins' && record.outcome !== 'flagCaptured') return null

    const attackerVisible = canSeePiece(
      { id: 'emotion-attacker', type: record.pieceType, owner: record.seat },
      viewerSeat,
      visibility,
      revealedFlags,
      visibilityContext,
    )
    if (!attackerVisible) return null

    const battle = buildBattleResult(record, game.board, battleContext)
    if (!battle) return null

    if (record.outcome === 'attackerWins') {
      if (record.capturedType === null || record.capturedOwner === null) return null
      const defenderVisible = canSeePiece(
        { id: 'emotion-defender', type: record.capturedType, owner: record.capturedOwner },
        viewerSeat,
        visibility,
        revealedFlags,
        visibilityContext,
      )
      // 暗子不可见时绝不因为“吃掉了某个隐藏棋种”而改变角色表情
      if (!defenderVisible) return null
      if (battle.tone !== 'capture' && battle.tone !== 'mine') return null
    } else if (battle.tone !== 'flag') {
      return null
    }

    return proudKeyFor(record)
  }

  const participantContext = { eliminated, teams, participants: game.participants }
  for (const seat of SEATS) {
    const team = teamOfSeat(seat)
    const teammateOut = SEATS.some(
      (other) =>
        other !== seat &&
        teamOfSeat(other) === team &&
        Boolean(eliminated[other]) &&
        isParticipantSeat(other, participantContext),
    )
    const tense = Boolean(revealedFlags[seat]) || teammateOut
    const thinking = live && game.turn === seat
    const proudKey = tense ? null : visibleCapture(seat)

    const baseEmotion: AvatarEmotion = tense ? 'tense' : thinking ? 'thinking' : 'idle'
    result[seat] = {
      emotion: proudKey ? 'proud' : baseEmotion,
      baseEmotion,
      proudKey,
    }
  }
  return result
}

// 交接幕布头像使用该交接座位的当前公开状态：布阵或回合交接通常为常态/思考，已亮旗则保持紧张。
export const deriveHandoffEmotion = (input: SeatEmotionInput, seat: Seat): AvatarEmotion =>
  deriveSeatEmotions(input)[seat].emotion