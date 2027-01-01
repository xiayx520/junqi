import { PIECE_DEFS } from './pieces.ts'
import { isParticipantSeat, sameSide } from './relations.ts'
import { canSeePiece } from './view.ts'
import type {
  Board,
  GameState,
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
  participants?: Record<Seat, boolean>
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
        ...(record.flagDown ? { detail: '军旗被炸毁' } : {}),
        ...(attackerIsBomb || defenderIsBomb
          ? { ruleHint: '炸弹与任意棋子同归于尽' }
          : {}),
      }
    }
    case 'flagCaptured': {
      const defenderOwner = record.capturedOwner
      const eliminated = ctx.eliminated
      const hasAliveTeammate =
        defenderOwner !== null &&
        eliminated !== undefined &&
        ([0, 1, 2, 3] as Seat[]).some(
          (seat) =>
            seat !== defenderOwner &&
            sameSide(ctx.teams, defenderOwner, seat) &&
            !eliminated[seat] &&
            isParticipantSeat(seat, {
              eliminated,
              teams: ctx.teams,
              participants: ctx.participants,
            }),
        )
      return {
        ...base,
        tone: 'flag',
        title: `${attackerLabel} 夺得军旗`,
        ruleHint: hasAliveTeammate ? '夺得军旗，淘汰该玩家' : '夺得军旗即获胜',
      }
    }
  }
  return null
}

export type DialogueEvent =
  | 'start'
  | 'capture'
  | 'captured'
  | 'flagReveal'
  | 'teammateOut'
  | 'drawRequest'
  | 'win'
  | 'lose'

export interface DialogueCandidate {
  key: string
  groupId: string
  seat: Seat
  event: DialogueEvent
}

export interface DialogueCandidateInput {
  stage: 'setup' | 'play' | 'end'
  game: GameState | null
  handoff?: boolean
  replayIndex?: number | null
  autoPlay?: boolean
  viewerSeat: Seat | null
  turnStartedAt?: number
  drawRequester?: Seat | null
}

const SEAT_ORDER: Seat[] = [0, 1, 2, 3]

const teamFor = (game: GameState, seat: Seat): Team => game.teams?.[seat] ?? (seat % 2 === 0 ? 0 : 1)

const addCandidate = (
  list: DialogueCandidate[],
  seen: Set<string>,
  candidate: DialogueCandidate,
) => {
  if (seen.has(candidate.key)) return
  seen.add(candidate.key)
  list.push(candidate)
}

// 台词候选只依赖公开事件（走子结果、出局、亮旗、求和、胜负），不读取任何隐藏棋种。
export const deriveDialogueCandidates = (input: DialogueCandidateInput): DialogueCandidate[] => {
  const { stage, game, viewerSeat, drawRequester } = input
  if (!game) return []
  if (stage !== 'play' && stage !== 'end') return []
  if (input.handoff || input.replayIndex !== null && input.replayIndex !== undefined || input.autoPlay) {
    return []
  }

  const candidates: DialogueCandidate[] = []
  const seen = new Set<string>()
  const record = game.record

  if (stage === 'play' && game.moveCount === 0 && record === null && game.winner === null) {
    const key = `start:${input.turnStartedAt ?? 'init'}`
    addCandidate(candidates, seen, {
      key,
      groupId: key,
      seat: game.turn,
      event: 'start',
    })
  }

  if (stage === 'play' && record) {
    const groupId = `move:${record.index}`
    const defenderOwner = record.capturedOwner
    const survivingDefender = record.outcome === 'defenderWins' ? game.board[record.to]?.owner ?? null : null

    if (record.outcome === 'attackerWins' || record.outcome === 'flagCaptured') {
      addCandidate(candidates, seen, {
        key: `${groupId}:capture:${record.seat}`,
        groupId,
        seat: record.seat,
        event: 'capture',
      })
      if (defenderOwner !== null && defenderOwner !== record.seat) {
        addCandidate(candidates, seen, {
          key: `${groupId}:captured:${defenderOwner}`,
          groupId,
          seat: defenderOwner,
          event: 'captured',
        })
      }
    } else if (record.outcome === 'defenderWins') {
      addCandidate(candidates, seen, {
        key: `${groupId}:captured:${record.seat}`,
        groupId,
        seat: record.seat,
        event: 'captured',
      })
      if (survivingDefender !== null && survivingDefender !== record.seat) {
        addCandidate(candidates, seen, {
          key: `${groupId}:capture:${survivingDefender}`,
          groupId,
          seat: survivingDefender,
          event: 'capture',
        })
      }
    } else if (record.outcome === 'bothDie') {
      addCandidate(candidates, seen, {
        key: `${groupId}:captured:${record.seat}`,
        groupId,
        seat: record.seat,
        event: 'captured',
      })
      if (defenderOwner !== null && defenderOwner !== record.seat) {
        addCandidate(candidates, seen, {
          key: `${groupId}:captured:${defenderOwner}`,
          groupId,
          seat: defenderOwner,
          event: 'captured',
        })
      }
    }
  }

  // 亮旗是公开信息：由仍在场的对手阵营任选一人提醒，避免暴露具体隐藏棋种。
  if (game.revealedFlags && game.eliminated) {
    SEAT_ORDER.forEach((flagSeat) => {
      if (!game.revealedFlags[flagSeat]) return
      const flagTeam = teamFor(game, flagSeat)
      const speaker =
        SEAT_ORDER.find(
          (seat) =>
            seat !== flagSeat &&
            !game.eliminated[seat] &&
            teamFor(game, seat) !== flagTeam,
        ) ?? null
      if (speaker === null) return
      addCandidate(candidates, seen, {
        key: `flag:${flagSeat}`,
        groupId: `flag:${flagSeat}`,
        seat: speaker,
        event: 'flagReveal',
      })
    })
  }

  // 队友出局只需按淘汰状态生成一次；调用方按 key 去重，不会在后续步数重复触发。
  if (game.eliminated) {
    const participantContext = {
      eliminated: game.eliminated,
      teams: game.teams,
      participants: game.participants,
    }
    SEAT_ORDER.forEach((outSeat) => {
      if (!game.eliminated[outSeat]) return
      if (!isParticipantSeat(outSeat, participantContext)) return
      const outTeam = teamFor(game, outSeat)
      const teammate =
        SEAT_ORDER.find(
          (seat) =>
            seat !== outSeat &&
            teamFor(game, seat) === outTeam &&
            !game.eliminated[seat] &&
            isParticipantSeat(seat, participantContext),
        ) ?? null
      if (teammate === null) return
      addCandidate(candidates, seen, {
        key: `out:${outSeat}`,
        groupId: `out:${outSeat}`,
        seat: teammate,
        event: 'teammateOut',
      })
    })
  }

  if (stage === 'play' && drawRequester !== null && drawRequester !== undefined && game.winner === null) {
    const groupId = `draw:${drawRequester}:${game.moveCount}`
    addCandidate(candidates, seen, {
      key: groupId,
      groupId,
      seat: drawRequester,
      event: 'drawRequest',
    })
  }

  if (stage === 'end' && viewerSeat !== null && game.winner !== null && game.winner !== 'draw') {
    const viewerTeam = teamFor(game, viewerSeat)
    addCandidate(candidates, seen, {
      key: `end:${game.winner}:${viewerSeat}:${game.moveCount}`,
      groupId: 'end',
      seat: viewerSeat,
      event: viewerTeam === game.winner ? 'win' : 'lose',
    })
  }

  return candidates
}