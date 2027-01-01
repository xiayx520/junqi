import { memo, useEffect, useState } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { deriveSeatEmotions } from '../game/emotions'
import { SEAT_NAMES, teamOf } from '../game/pieces'
import {
  SEAT_SHAPE_LABELS,
  seatRelation,
  seatShape,
  type SeatRelation,
} from '../game/relations'
import type { Seat } from '../game/types'
import { findUnlockItem } from '../content/unlocks'
import { useJunqi } from '../store/gameStore'
import { Avatar } from './Avatar'
import { SeatShapeIcon } from './SeatShapeIcon'
import { UnlockGlyph } from './UnlockGlyph'

const RELATION_LABELS: Record<SeatRelation, string> = {
  self: '我方',
  ally: '队友',
  enemy: '敌方',
}

function AllianceEmblem({ team }: { team: 0 | 1 }) {
  return (
    <span className={`alliance-emblem team-${team}`} aria-hidden="true">
      <svg viewBox="0 0 100 100" focusable="false" aria-hidden="true">
        {team === 0 ? (
          <>
            <path
              d="M50 6 82 20v28c0 22-13 36-32 46C31 84 18 70 18 48V20Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              d="M50 24 56 40l17 1-13 10 4 16-14-9-14 9 4-16-13-10 17-1Z"
              fill="currentColor"
            />
          </>
        ) : (
          <>
            <circle cx="50" cy="50" r="40" fill="none" stroke="currentColor" strokeWidth="4" />
            <circle
              cx="50"
              cy="50"
              r="29"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeDasharray="4 5"
            />
            <path d="M50 22 75 68H25Z" fill="currentColor" />
          </>
        )}
      </svg>
    </span>
  )
}

export const PlayerCard = memo(function PlayerCard({ seat }: { seat: Seat }) {
  const profile = useJunqi((state) => state.profiles.find((item) => item.seat === seat))
  const equipped = useJunqi((state) => state.progress.equipped[seat])
  const mode = useJunqi((state) => state.settings.mode)
  const colorBlindAssist = useJunqi((state) => state.settings.colorBlindAssist)
  const avatarAnimate = useJunqi((state) => state.settings.avatarAnimate)
  const animationLevel = useJunqi((state) => state.settings.animationLevel)
  const lowPerformanceMode = useJunqi((state) => state.settings.lowPerformanceMode)
  const visibility = useJunqi((state) => state.settings.visibility)
  const game = useJunqi((state) => state.game)
  const gameTeams = game?.teams
  const online = mode === 'online'
  const seatInfo = useJunqi((state) => state.roomSeats[seat])
  const perspective = useJunqi((state) => state.perspective)
  const displayPos = ((seat - perspective + 4) % 4) as Seat
  const roomStatus = useJunqi((state) => state.roomStatus)
  const spectating = useJunqi((state) => state.spectating)
  const mySeat = useJunqi((state) => state.mySeat)
  const swapIdle = useJunqi((state) => state.swapRequest === null)
  const onlineSwap = useJunqi((state) => state.onlineSwap)
  const replayPlayerNames = useJunqi((state) => state.replayPlayerNames)
  const stage = useJunqi((state) => state.stage)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const handoff = useJunqi((state) => state.handoff)
  const handoffActive = handoff !== null
  const winner = game?.winner ?? null
  const gameLive = winner == null
  const turnSeat = game?.turn ?? null
  const eliminatedMap = game?.eliminated
  const replaying = replayIndex !== null
  const replayNameRaw = replayPlayerNames?.[seat]
  const replayNameTrimmed = typeof replayNameRaw === 'string' ? replayNameRaw.trim() : ''
  const participants = game?.participants
  const replayEmptySeat =
    replaying &&
    (participants
      ? !participants[seat]
      : Array.isArray(replayPlayerNames) && replayNameTrimmed === '')
  const eliminated = !replayEmptySeat && Boolean(eliminatedMap?.[seat])
  const mySeatEliminated = mySeat !== null ? Boolean(eliminatedMap?.[mySeat]) : false
  const setupSeat = useJunqi((state) => state.setupSeat)
  const roomDuel = useJunqi((state) => state.roomDuel)
  const takeoverOn = useJunqi((state) => Boolean(state.takeover[seat]))
  const restartVoted = useJunqi((state) => Boolean(state.restartVotes[seat]))
  const onlineTakeover = useJunqi((state) => state.onlineTakeover)
  const setPerspective = useJunqi((state) => state.setPerspective)
  const canSwapSeat =
    online &&
    roomStatus === 'setup' &&
    !spectating &&
    mySeat !== null &&
    seat !== mySeat &&
    swapIdle
  const viewerSeat: Seat | null =
    mode === 'ai' ? HUMAN_SEAT : online ? mySeat : perspective
  const relation = seatRelation(viewerSeat, seat, gameTeams)
  const team = gameTeams?.[seat] ?? teamOf(seat)
  const shape = seatShape(seat)

  // 情绪只绑定公开事件；暗子可见性口径与棋盘、战斗结果卡保持一致
  const visionViewerSeat: Seat | null =
    stage === 'setup'
      ? online && mySeat === null
        ? null
        : setupSeat
      : replayIndex !== null || stage === 'end' || winner !== null
        ? null
        : mode === 'ai'
          ? HUMAN_SEAT
          : online
            ? mySeat
            : turnSeat
  const publicOnly =
    online && mySeat === null && stage === 'play' && replayIndex === null && winner === null
  const seatEmotion = deriveSeatEmotions({
    stage,
    game,
    handoff,
    replayIndex,
    viewerSeat: visionViewerSeat,
    visibility,
    eliminated: eliminatedMap,
    teams: gameTeams,
    lastMoveRecord: game?.record ?? null,
    publicOnly,
  })[seat]
  const proudKey = seatEmotion.proudKey
  const [proudWindow, setProudWindow] = useState<{ key: string | null; active: boolean }>({
    key: null,
    active: false,
  })

  // 渲染期同步“得意”计时窗口，保证键值变化的首帧就切到新表情
  if (proudWindow.key !== proudKey) {
    setProudWindow({ key: proudKey, active: proudKey !== null })
  }
  useEffect(() => {
    if (!proudKey) return
    const timer = window.setTimeout(() => {
      setProudWindow((current) =>
        current.key === proudKey ? { key: current.key, active: false } : current,
      )
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [proudKey])
  const emotion =
    seatEmotion.emotion === 'proud' && proudKey
      ? proudWindow.key === proudKey && proudWindow.active
        ? 'proud'
        : seatEmotion.baseEmotion
      : seatEmotion.emotion
  const avatarMotion = avatarAnimate && animationLevel !== 'reduced' && !lowPerformanceMode

  // 联机模式下空座位不显示本地默认昵称，用友好占位卡代替
  if ((online && !seatInfo) || replayEmptySeat) {
    const emptySeat = replayEmptySeat && !online
    return (
      <div className={`player-card empty-player seat-${seat} pos-${displayPos}`}>
        <div className="card-aura" />
        {canSwapSeat && (
          <button
            type="button"
            className="card-swap"
            onClick={() => onlineSwap(seat)}
          >
            移到空位
          </button>
        )}
        <div className="empty-seat-body">
          <span className="empty-seat-icon">＋</span>
          <span className="empty-seat-text">{emptySeat ? '空位' : '等待玩家加入'}</span>
        </div>
        <div className="card-footer">
          <span className="seat-chip">{SEAT_NAMES[displayPos]}</span>
        </div>
      </div>
    )
  }

  if (!profile) return null

  const active =
    stage === 'play' &&
    replayIndex === null &&
    !handoffActive &&
    gameLive &&
    turnSeat === seat
  const setupActive =
    !online &&
    stage === 'setup' &&
    setupSeat === seat
  const currentView = perspective === seat
  // 单机模式下除玩家座位外的三家由电脑控制
  const isAi = mode === 'ai' && seat !== HUMAN_SEAT
  const isSelf = online && mySeat === seat
  const disconnected = online && seatInfo !== null && !seatInfo.connected
  const displayName = online
    ? (seatInfo?.name ?? profile.name)
    : (replayNameTrimmed || profile.name)
  const canToggleTakeover =
    online &&
    roomStatus === 'play' &&
    !spectating &&
    mySeat !== null &&
    seatInfo !== null &&
    seat !== mySeat &&
    !seatInfo.connected &&
    !eliminated &&
    !mySeatEliminated &&
    (roomDuel || seat % 2 === mySeat % 2)
  const onlineStatus =
    online && seatInfo
      ? roomStatus === 'setup'
        ? seatInfo.confirmed
          ? '已提交阵型'
          : '布阵中'
        : roomStatus === 'play'
          ? eliminated
            ? null
            : takeoverOn
              ? 'AI 代管'
              : turnSeat === seat
                ? '行动中'
                : '等待中'
          : roomStatus === 'end'
            ? restartVoted
              ? '已准备新局'
              : seatInfo.replaying
                ? '复盘中'
                : '结算中'
            : null
      : null
  const ribbonClass =
    onlineStatus === '已提交阵型' || onlineStatus === '已准备新局'
      ? 'done'
      : onlineStatus === '复盘中'
        ? 'replay'
        : onlineStatus === '结算中'
          ? 'settled'
          : onlineStatus === 'AI 代管'
            ? 'replay'
            : ''

  const mainCard = (
    <div
      className={[
        'player-card',
        `seat-${seat}`,
        `pos-${displayPos}`,
        `team-${team}`,
        relation ? `relation-${relation}` : '',
        isAi ? 'ai-player' : '',
        active ? 'active' : '',
        setupActive ? 'setup-active' : '',
        eliminated ? 'eliminated' : '',
        currentView ? 'current-view' : '',
        disconnected ? 'offline-player' : '',
        takeoverOn ? 'takeover-active' : '',
        `emotion-${emotion}`,
        equipped.frame ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="card-aura" />
      {equipped.frame && <div className="card-frame" aria-hidden="true" />}
      <AllianceEmblem team={team} />
      {equipped.badge && (
        <span
          className={`collect-badge ${equipped.badge}`}
          title={findUnlockItem(equipped.badge)?.name}
          aria-label={findUnlockItem(equipped.badge)?.name}
        >
          <UnlockGlyph id={equipped.badge} />
        </span>
      )}
      <div className="card-avatar-wrap">
        <Avatar
          variant={profile.avatar}
          className="card-avatar"
          emotion={emotion}
          animate={avatarMotion}
        />
        {takeoverOn ? (
          <span className="avatar-status avatar-status-takeover">无线电接管</span>
        ) : disconnected ? (
          <span className="avatar-status avatar-status-offline">通讯中断</span>
        ) : null}
      </div>
      {canToggleTakeover && (
        <button
          type="button"
          className={`card-takeover ${takeoverOn ? 'is-on' : ''}`}
          onClick={() => onlineTakeover(seat, !takeoverOn)}
          title="队友掉线后可由队友或双人局对手开启 AI 代管"
        >
          {takeoverOn ? '取消代管' : 'AI 代管'}
        </button>
      )}
      {canSwapSeat && (
        <button
          type="button"
          className="card-swap"
          onClick={() => onlineSwap(seat)}
          title="向该玩家发起换位请求"
        >
          请求换位
        </button>
      )}
      {!online && (
        <button
          type="button"
          className="view-switch"
          onClick={() => setPerspective(seat)}
          title={`切换到 ${profile.name} 的视角`}
        >
          切换视角
        </button>
      )}
      <div className="card-footer">
        {relation ? (
          <span className={`relation-tag relation-${relation}`}>
            {RELATION_LABELS[relation]}
          </span>
        ) : (
          <span className="diamond">◆</span>
        )}
        <span className="player-name">{displayName}</span>
        {isAi && <span className="ai-chip">电脑</span>}
        {isSelf && <span className="ai-chip self-chip">你</span>}
        {disconnected && <span className="ai-chip offline-chip">掉线</span>}
        {colorBlindAssist && (
          <span
            className={`seat-shape shape-${shape}`}
            title={SEAT_SHAPE_LABELS[shape]}
            aria-hidden="true"
          >
            <SeatShapeIcon shape={shape} />
          </span>
        )}
        <span className="seat-chip">{SEAT_NAMES[displayPos]}</span>
      </div>
      {(online ? onlineStatus !== null : active || setupActive) && (
        <div className={`acting-ribbon ${ribbonClass}`}>
          {online
            ? onlineStatus
            : setupActive
              ? '布阵中'
              : isAi
                ? '思考中'
                : '行动中'}
        </div>
      )}
      {eliminated && <div className="out-stamp">出局</div>}
      {currentView && <div className="view-corner">当前视角</div>}
    </div>
  )

  if (!active) return mainCard

  return (
    <>
      {mainCard}
      <span className={`acting-arrow pos-${displayPos}`} aria-hidden="true">
        <svg viewBox="0 0 24 16" focusable="false" aria-hidden="true">
          <path d="M12 1 L23 15 L12 10.5 L1 15 Z" />
        </svg>
      </span>
    </>
  )
})