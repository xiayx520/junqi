import { useJunqi } from '../store/gameStore'

export function SetupBar() {
  const state = useJunqi()
  if (state.stage !== 'setup') return null
  const profile = state.profiles.find((item) => item.seat === state.setupSeat)
  const error = state.setupErrors[0]

  return (
    <div className="setup-bar">
      <div className="setup-main">
        <span className="setup-tag">布阵阶段</span>
        <span className="setup-player">{profile?.name ?? '玩家'}</span>
        <span className={`setup-valid ${error ? 'bad' : 'good'}`}>
          {error ? '需调整' : '阵型合规'}
        </span>
        <span className="setup-hint">点击两枚棋子交换位置</span>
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
        <div className="setup-buttons">
          <button type="button" className="btn btn-mini" onClick={() => state.randomizeSetup()}>
            随机布阵
          </button>
          <button type="button" className="btn btn-mini btn-green" onClick={() => state.completeSetup()}>
            完成布阵
          </button>
          <button type="button" className="btn btn-mini btn-orange" onClick={() => state.randomizeAllAndStart()}>
            全部随机开局
          </button>
        </div>
      </div>
    </div>
  )
}
