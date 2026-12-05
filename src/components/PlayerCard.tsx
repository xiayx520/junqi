import { HUMAN_SEAT } from '../game/ai'
import { SEAT_NAMES } from '../game/pieces'
import type { Seat } from '../game/types'
import { useJunqi } from '../store/gameStore'
import { Avatar } from './Avatar'

export function PlayerCard({ seat }: { seat: Seat }) {
  const state = useJunqi()
  const profile = state.profiles.find((item) => item.seat === seat)
  const active =
    state.stage === 'play' &&
    state.replayIndex === null &&
    !state.handoff &&
    state.game?.winner == null &&
    state.game?.turn === seat
  const setupActive =
    state.stage === 'setup' &&
    state.setupSeat === seat &&
    (state.settings.mode !== 'online' || state.roomStatus === 'setup')
  const eliminated = Boolean(state.game?.eliminated[seat])
  const currentView = state.perspective === seat
  // 单机模式下除玩家座位外的三家由电脑控制
  const isAi = state.settings.mode === 'ai' && seat !== HUMAN_SEAT
  const online = state.settings.mode === 'online'
  const isSelf = online && state.mySeat === seat
  const disconnected = online && state.roomSeats[seat] !== null && !state.roomSeats[seat]?.connected
  // 视角切换时，角色卡随棋盘一起旋转到对应屏幕方位
  const displayPos = ((seat - state.perspective + 4) % 4) as Seat

  if (!profile) return null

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
        <span className="player-name">{profile.name}</span>
        {isAi && <span className="ai-chip">电脑</span>}
        {isSelf && <span className="ai-chip self-chip">你</span>}
        {disconnected && <span className="ai-chip offline-chip">掉线</span>}
        <span className="seat-chip">{SEAT_NAMES[displayPos]}</span>
      </div>
      {(active || setupActive) && (
        <div className="acting-ribbon">
          {setupActive ? '布阵中' : isAi ? '思考中' : '行动中'}
        </div>
      )}
      {eliminated && <div className="out-stamp">出局</div>}
      {currentView && <div className="view-corner">当前视角</div>}
    </div>
  )
}
