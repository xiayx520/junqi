import { memo } from 'react'
import { useJunqi } from '../store/gameStore'

export const SetupBar = memo(function SetupBar() {
  const stage = useJunqi((state) => state.stage)
  const mode = useJunqi((state) => state.settings.mode)
  const spectating = useJunqi((state) => state.spectating)
  const roomId = useJunqi((state) => state.roomId)
  const setupSeat = useJunqi((state) => state.setupSeat)
  const profile = useJunqi((state) =>
    state.profiles.find((item) => item.seat === state.setupSeat),
  )
  const hasError = useJunqi((state) => Boolean(state.setupErrors[0]))
  const submitted = useJunqi(
    (state) => state.mySeat !== null && Boolean(state.confirmed[state.mySeat]),
  )
  const submittedCount = useJunqi(
    (state) => state.roomSeats.filter((info) => info?.confirmed).length,
  )
  const duelPair = useJunqi((state) => {
    const occupied = state.roomSeats.filter((info) => info !== null)
    return (
      occupied.length === 2 &&
      Math.abs((occupied[0]?.seat ?? 0) - (occupied[1]?.seat ?? 0)) === 2
    )
  })
  const confirmed = useJunqi((state) => state.confirmed)

  if (stage !== 'setup') return null
  if (mode === 'online' && spectating) {
    return (
      <div className="setup-bar">
        <div className="setup-main">
          <span className="setup-tag">联机旁观</span>
          <span className="setup-player">房间 {roomId ?? '未连接'}</span>
          <span className="setup-valid good">旁观中</span>
          <span className="setup-hint">你正在旁观本局，进入复盘后可查看棋谱并发表评论</span>
        </div>
      </div>
    )
  }
  const online = mode === 'online'

  return (
    <div className="setup-bar">
      <div className="setup-main">
        <span className="setup-tag">
          {online ? '联机布阵' : mode === 'ai' ? '单机布阵' : '布阵阶段'}
        </span>
        <span className="setup-player">{online ? roomId ?? '未连接' : (profile?.name ?? '玩家')}</span>
        <span className={`setup-valid ${hasError ? 'bad' : 'good'}`}>
          {hasError ? '需调整' : submitted ? '已提交' : '阵型合规'}
        </span>
        <div className="setup-progress">
          {[0, 1, 2, 3].map((seat) => (
            <span
              key={seat}
              className={[
                'setup-dot',
                confirmed[seat as 0 | 1 | 2 | 3] ? 'done' : '',
                setupSeat === seat ? 'current' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            />
          ))}
        </div>
        <span className="setup-hint">
          {online
            ? duelPair
              ? submitted
                ? `已形成对位双人，等待对方完成调度（${submittedCount}/2）`
                : '已形成对位双人，双方完成调度后自动开始双人对战'
              : submitted
                ? `已提交 ${submittedCount}/4，等待其他玩家完成调度`
                : '进入房间即可布阵，点击两枚棋子交换位置，完成后点击完成调度'
            : mode === 'ai'
              ? '电脑已自动布阵，点击两枚棋子调整你的阵型'
              : '点击两枚棋子交换位置'}
        </span>
      </div>
    </div>
  )
})