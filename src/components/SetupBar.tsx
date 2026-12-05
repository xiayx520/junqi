import { useJunqi } from '../store/gameStore'

export function SetupBar() {
  const state = useJunqi()
  if (state.stage !== 'setup') return null
  const profile = state.profiles.find((item) => item.seat === state.setupSeat)
  const error = state.setupErrors[0]
  const online = state.settings.mode === 'online'
  const submitted =
    online && state.mySeat !== null ? Boolean(state.confirmed[state.mySeat]) : false
  const submittedCount = state.roomSeats.filter((info) => info?.confirmed).length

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
        <span className="setup-hint">
          {online
            ? submitted
              ? `已提交 ${submittedCount}/4，等待其他玩家完成调度`
              : '进入房间即可布阵，点击两枚棋子交换位置，完成后点击完成调度'
            : state.settings.mode === 'ai'
              ? '电脑已自动布阵，点击两枚棋子调整你的阵型'
              : '点击两枚棋子交换位置'}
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
      </div>
    </div>
  )
}
