import { useJunqi } from '../store/gameStore'
import { Avatar } from './Avatar'

export function HandoffOverlay() {
  const state = useJunqi()
  const handoff = state.handoff
  if (!handoff) return null
  const profile = state.profiles.find((item) => item.seat === handoff.seat)
  const dispatchedProfile =
    handoff.kind === 'setup' && state.lastDispatchSeat !== null
      ? state.profiles.find((item) => item.seat === state.lastDispatchSeat)
      : null

  return (
    <div className="handoff">
      <div className="handoff-panel">
        <div className="handoff-kicker">
          {handoff.kind === 'setup' ? '布阵交接' : '回合交接'}
        </div>
        {dispatchedProfile && (
          <div className="handoff-done">✓ {dispatchedProfile.name} 完成调度</div>
        )}
        <h2>请将设备交给</h2>
        <div className="handoff-avatar">
          <Avatar variant={profile?.avatar ?? 0} />
        </div>
        <div className="handoff-name">{profile?.name ?? '玩家'}</div>
        <div className="handoff-role">
          {handoff.kind === 'setup' ? '请布置你的阵型' : '轮到你行棋了'}
        </div>
        <p className="handoff-tip">
          {handoff.kind === 'setup'
            ? '上一位玩家已完成调度，请下一位继续布阵。'
            : state.settings.visibility === 'open'
              ? '当前为全明模式，四家棋子均可见。'
              : '棋盘已遮蔽，请勿偷看其他玩家的暗子。'}
        </p>
        <button type="button" className="btn btn-orange handoff-btn" onClick={() => state.dismissHandoff()}>
          我已准备好
        </button>
        {handoff.kind === 'setup' && state.lastDispatchSeat !== null && (
          <button
            type="button"
            className="btn btn-ghost handoff-cancel"
            onClick={() => state.cancelDispatch()}
          >
            取消调度
          </button>
        )}
      </div>
    </div>
  )
}
