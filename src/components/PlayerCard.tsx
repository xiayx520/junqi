import { HUMAN_SEAT } from '../game/ai'
import { SEAT_NAMES } from '../game/pieces'
import type { Seat } from '../game/types'
import { useJunqi } from '../store/gameStore'
import { Avatar } from './Avatar'

export function PlayerCard({ seat }: { seat: Seat }) {
  const state = useJunqi()
  const profile = state.profiles.find((item) => item.seat === seat)
  const online = state.settings.mode === 'online'
  const seatInfo = online ? state.roomSeats[seat] : null
  const displayPos = ((seat - state.perspective + 4) % 4) as Seat
  const canSwapSeat =
    online &&
    state.roomStatus === 'setup' &&
    !state.spectating &&
    state.mySeat !== null &&
    seat !== state.mySeat &&
    state.swapRequest === null

  // 联机模式下空座位不显示本地默认昵称，用友好占位卡代替
  if (online && !seatInfo) {
    return (
      <div className={`player-card empty-player seat-${seat} pos-${displayPos}`}>
        <div className="card-aura" />
        {canSwapSeat && (
          <button
            type="button"
            className="card-swap"
            onClick={() => state.onlineSwap(seat)}
          >
            移到空位
          </button>
        )}
        <div className="empty-seat-body">
          <span className="empty-seat-icon">＋</span>
          <span className="empty-seat-text">等待玩家加入</span>
        </div>
        <div className="card-footer">
          <span className="seat-chip">{SEAT_NAMES[displayPos]}</span>
        </div>
      </div>
    )
  }

  if (!profile) return null

  const active =
    state.stage === 'play' &&
    state.replayIndex === null &&
    !state.handoff &&
    state.game?.winner == null &&
    state.game?.turn === seat
  const setupActive =
    !online &&
    state.stage === 'setup' &&
    state.setupSeat === seat
  const eliminated = Boolean(state.game?.eliminated[seat])
  const currentView = state.perspective === seat
  // 单机模式下除玩家座位外的三家由电脑控制
  const isAi = state.settings.mode === 'ai' && seat !== HUMAN_SEAT
  const isSelf = online && state.mySeat === seat
  const disconnected = online && seatInfo !== null && !seatInfo.connected
  const displayName = online ? (seatInfo?.name ?? profile.name) : profile.name
  const canToggleTakeover =
    online &&
    state.roomStatus === 'play' &&
    !state.spectating &&
    state.mySeat !== null &&
    seatInfo !== null &&
    seat !== state.mySeat &&
    !seatInfo.connected &&
    !state.game?.eliminated[seat] &&
    !state.game?.eliminated[state.mySeat] &&
    (state.roomDuel || seat % 2 === state.mySeat % 2)
  const onlineStatus =
    online && seatInfo
      ? state.roomStatus === 'setup'
        ? seatInfo.confirmed
          ? '已提交阵型'
          : '布阵中'
        : state.roomStatus === 'play'
          ? eliminated
            ? null
            : state.takeover[seat]
              ? 'AI 代管'
              : state.game?.turn === seat
                ? '行动中'
                : '等待中'
          : state.roomStatus === 'end'
            ? state.restartVotes[seat]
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

  return (
    <div
      className={[
        'player-card',
        `seat-${seat}`,
        `pos-${displayPos}`,
        isAi ? 'ai-player' : '',
        active ? 'active' : '',
        setupActive ? 'setup-active' : '',
        eliminated ? 'eliminated' : '',
        currentView ? 'current-view' : '',
        disconnected ? 'offline-player' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="card-aura" />
      <Avatar variant={profile.avatar} className="card-avatar" />
      {canToggleTakeover && (
        <button
          type="button"
          className={`card-takeover ${state.takeover[seat] ? 'is-on' : ''}`}
          onClick={() => state.onlineTakeover(seat, !state.takeover[seat])}
          title="队友掉线后可由队友或双人局对手开启 AI 代管"
        >
          {state.takeover[seat] ? '取消代管' : 'AI 代管'}
        </button>
      )}
      {canSwapSeat && (
        <button
          type="button"
          className="card-swap"
          onClick={() => state.onlineSwap(seat)}
          title="向该玩家发起换位请求"
        >
          请求换位
        </button>
      )}
      {!online && (
        <button
          type="button"
          className="view-switch"
          onClick={() => state.setPerspective(seat)}
          title={`切换到 ${profile.name} 的视角`}
        >
          切换视角
        </button>
      )}
      <div className="card-footer">
        <span className="diamond">◆</span>
        <span className="player-name">{displayName}</span>
        {isAi && <span className="ai-chip">电脑</span>}
        {isSelf && <span className="ai-chip self-chip">你</span>}
        {disconnected && <span className="ai-chip offline-chip">掉线</span>}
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
}
