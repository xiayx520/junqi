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
  const setupActive = state.stage === 'setup' && state.setupSeat === seat
  const eliminated = Boolean(state.game?.eliminated[seat])
  const currentView = state.perspective === seat

  if (!profile) return null

  return (
    <div
      className={[
        'player-card',
        `seat-${seat}`,
        active ? 'active' : '',
        setupActive ? 'setup-active' : '',
        eliminated ? 'eliminated' : '',
        currentView ? 'current-view' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="card-aura" />
      <div className="card-emblem">四国</div>
      <Avatar variant={profile.avatar} className="card-avatar" />
      <button
        type="button"
        className="view-switch"
        onClick={() => state.setPerspective(seat)}
        title={`切换到${SEAT_NAMES[seat]}视角`}
      >
        切换视角
      </button>
      <div className="card-footer">
        <span className="diamond">◆</span>
        <span className="player-name">{profile.name}</span>
        <span className="seat-chip">{SEAT_NAMES[seat]}</span>
      </div>
      {(active || setupActive) && (
        <div className="acting-ribbon">{setupActive ? '布阵中' : '行动中'}</div>
      )}
      {eliminated && <div className="out-stamp">出局</div>}
      {currentView && <div className="view-corner">当前视角</div>}
    </div>
  )
}
