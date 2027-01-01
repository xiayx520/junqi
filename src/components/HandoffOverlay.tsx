import { memo } from 'react'
import { findUnlockItem } from '../content/unlocks'
import { deriveSeatEmotions } from '../game/emotions'
import { useJunqi } from '../store/gameStore'
import { useDialogFocus } from '../ui/useDialogFocus'
import { Avatar } from './Avatar'
import { UnlockGlyph } from './UnlockGlyph'

export const HandoffOverlay = memo(function HandoffOverlay() {
  const handoff = useJunqi((state) => state.handoff)
  const profiles = useJunqi((state) => state.profiles)
  const lastDispatchSeat = useJunqi((state) => state.lastDispatchSeat)
  const visibility = useJunqi((state) => state.settings.visibility)
  const avatarAnimate = useJunqi((state) => state.settings.avatarAnimate)
  const animationLevel = useJunqi((state) => state.settings.animationLevel)
  const lowPerformanceMode = useJunqi((state) => state.settings.lowPerformanceMode)
  const stage = useJunqi((state) => state.stage)
  const game = useJunqi((state) => state.game)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const dismissHandoff = useJunqi((state) => state.dismissHandoff)
  const cancelDispatch = useJunqi((state) => state.cancelDispatch)
  const handoffSeat = handoff?.seat ?? 0
  const equipped = useJunqi((state) => state.progress.equipped[handoffSeat])
  const { ref } = useDialogFocus<HTMLDivElement>({
    open: handoff !== null,
    closeOnEscape: false,
    inertBackground: true,
    onClose: dismissHandoff,
  })
  if (!handoff) return null
  const profile = profiles.find((item) => item.seat === handoff.seat)
  const dispatchedProfile =
    handoff.kind === 'setup' && lastDispatchSeat !== null
      ? profiles.find((item) => item.seat === lastDispatchSeat)
      : null
  const emotion = deriveSeatEmotions({
    stage,
    game,
    // 交接幕布本身会遮住棋盘；允许轮到接手的座位显示“思考”，但不补弹得意
    handoff: null,
    replayIndex,
    viewerSeat: handoff.seat,
    visibility,
    lastMoveRecord: null,
  })[handoff.seat].emotion
  const avatarMotion = avatarAnimate && animationLevel !== 'reduced' && !lowPerformanceMode

  return (
    <div
      ref={ref}
      className="handoff"
      role="dialog"
      aria-modal="true"
      aria-labelledby="handoff-title"
      aria-describedby="handoff-tip"
    >
      <div
        className={`handoff-panel${equipped.frame ? ` ${equipped.frame}` : ''}`}
      >
        {equipped.frame && <div className="card-frame" aria-hidden="true" />}
        {equipped.badge && (
          <span
            className={`collect-badge handoff-badge ${equipped.badge}`}
            title={findUnlockItem(equipped.badge)?.name}
          >
            <UnlockGlyph id={equipped.badge} />
          </span>
        )}
        <div className="handoff-kicker">
          {handoff.kind === 'setup' ? '布阵交接' : '回合交接'}
        </div>
        {dispatchedProfile && (
          <div className="handoff-done">✓ {dispatchedProfile.name} 完成调度</div>
        )}
        <h2 id="handoff-title">请将设备交给</h2>
        <div className="handoff-avatar">
          <Avatar variant={profile?.avatar ?? 0} emotion={emotion} animate={avatarMotion} />
        </div>
        <div className="handoff-name">{profile?.name ?? '玩家'}</div>
        <div className="handoff-role">
          {handoff.kind === 'setup' ? '请布置你的阵型' : '轮到你行棋了'}
        </div>
        <p className="handoff-tip" id="handoff-tip">
          {handoff.kind === 'setup'
            ? '上一位玩家已完成调度，请下一位继续布阵。'
            : visibility === 'open'
              ? '当前为全明模式，四家棋子均可见。'
              : '棋盘已遮蔽，请勿偷看其他玩家的暗子。'}
        </p>
        <button type="button" className="btn btn-orange handoff-btn" onClick={() => dismissHandoff()}>
          我已准备好
        </button>
        {handoff.kind === 'setup' && lastDispatchSeat !== null && (
          <button
            type="button"
            className="btn btn-ghost handoff-cancel"
            onClick={() => cancelDispatch()}
          >
            取消调度
          </button>
        )}
      </div>
    </div>
  )
})