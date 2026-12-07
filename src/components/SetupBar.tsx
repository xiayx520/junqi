import { useJunqi } from '../store/gameStore'

export function SetupBar() {
  const state = useJunqi()
  if (state.stage !== 'setup') return null
  if (state.settings.mode === 'online' && state.spectating) {
    return (
      <div className="setup-bar">
        <div className="setup-main">
          <span className="setup-tag">联机旁观</span>
          <span className="setup-player">房间 {state.roomId ?? '未连接'}</span>
          <span className="setup-valid good">旁观中</span>
          <span className="setup-hint">你正在旁观本局，进入复盘后可查看棋谱并发表评论</span>
        </div>
      </div>
    )
  }
  const profile = state.profiles.find((item) => item.seat === state.setupSeat)
  const error = state.setupErrors[0]
  const online = state.settings.mode === 'online'
  const submitted =
    online && state.mySeat !== null ? Boolean(state.confirmed[state.mySeat]) : false
  const submittedCount = state.roomSeats.filter((info) => info?.confirmed).length
  const occupied = state.roomSeats.filter((info) => info !== null)
  const duelPair =
    occupied.length === 2 && Math.abs(occupied[0].seat - occupied[1].seat) === 2

  return (
    <div className="setup-bar">
      <div className="setup-main">
        <span className="setup-tag">
          {online ? '联机布阵' : state.settings.mode === 'ai' ? '单机布阵' : '布阵阶段'}
        </span>
        <span className="setup-player">{online ? state.roomId ?? '未连接' : (profile?.name ?? '玩家')}</span>
        <span className={`setup-valid ${error ? 'bad' : 'good'}`}>
          {error ? '需调整' : submitted ? '已提交' : '阵型合规'}
        </span>
        <div className="setup-progress">
          {[0, 1, 2, 3].map((seat) => (
            <span
              key={seat}
              className={[
                'setup-dot',
                state.confirmed[seat as 0 | 1 | 2 | 3] ? 'done' : '',
                state.setupSeat === seat ? 'current' : '',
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
            : state.settings.mode === 'ai'
              ? '电脑已自动布阵，点击两枚棋子调整你的阵型'
              : '点击两枚棋子交换位置'}
        </span>
      </div>
    </div>
  )
}
