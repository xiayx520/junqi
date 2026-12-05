import { useJunqi } from '../store/gameStore'
import { Avatar } from './Avatar'

export function HandoffOverlay() {
  const state = useJunqi()
  const handoff = state.handoff
  if (!handoff) return null
  const profile = state.profiles.find((item) => item.seat === handoff.seat)

  return (
    <div className="handoff">
      <div className="handoff-panel">
        <div className="handoff-kicker">
          {handoff.kind === 'setup' ? '布阵交接' : '回合交接'}
        </div>
        <h2>请将设备交给</h2>
        <div className="handoff-avatar">
          <Avatar variant={profile?.avatar ?? 0} />
        </div>
        <div className="handoff-name">{profile?.name ?? '玩家'}</div>
        <div className="handoff-role">
          {handoff.kind === 'setup' ? '请布置你的阵型' : '轮到你行棋了'}
        </div>
        <p className="handoff-tip">
          {state.settings.visibility === 'open'
            ? '当前为全明模式，四家棋子均可见。'
            : '棋盘已遮蔽，请勿偷看其他玩家的暗子。'}
        </p>
        <button type="button" className="btn btn-orange handoff-btn" onClick={() => state.dismissHandoff()}>
          我已准备好
        </button>
      </div>
    </div>
  )
}
