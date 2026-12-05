import { useJunqi } from '../store/gameStore'

export function SideActions() {
  const state = useJunqi()
  const canReplay = state.timeline.length > 1

  return (
    <div className="side-actions">
      <button type="button" className="btn btn-orange" onClick={() => state.openModal('import')}>
        调入复盘
      </button>
      <button type="button" className="btn btn-orange" onClick={() => state.saveLayoutToFile()}>
        保存布局
      </button>
      <button
        type="button"
        className={`btn btn-gold ${state.autoPlay ? 'is-on' : ''} ${canReplay ? '' : 'is-disabled'}`}
        onClick={() => state.toggleAutoPlay()}
        title={canReplay ? '自动播放复盘' : '暂无复盘记录'}
      >
        自动播放
      </button>
      <button
        type="button"
        className={`btn btn-green ${canReplay ? '' : 'is-disabled'}`}
        onClick={() => state.startReplay()}
      >
        新版复盘器
      </button>
    </div>
  )
}
