import { useJunqi } from '../store/gameStore'

export function SideActions() {
  const state = useJunqi()

  if (state.stage === 'setup') {
    // 完成调度后进入交接等待，四个调度功能隐藏，只保留取消调度
    if (state.handoff?.kind === 'setup') {
      return (
        <div className="side-actions">
          <button type="button" className="btn btn-orange" onClick={() => state.cancelDispatch()}>
            取消调度
          </button>
        </div>
      )
    }
    return (
      <div className="side-actions">
        <button type="button" className="btn btn-orange" onClick={() => state.completeSetup()}>
          完成调度
        </button>
        <button type="button" className="btn btn-orange" onClick={() => state.openModal('importLayout')}>
          调入布局
        </button>
        <button type="button" className="btn btn-orange" onClick={() => state.saveLayoutToFile()}>
          保存布局
        </button>
        <button type="button" className="btn btn-orange" onClick={() => state.openModal('importReplay')}>
          调入复盘
        </button>
      </div>
    )
  }

  // 对局进行中不提供复盘入口，结束后才显示
  if (state.stage === 'play') return null

  const canReplay = state.timeline.length > 1
  return (
    <div className="side-actions">
      <button type="button" className="btn btn-orange" onClick={() => state.openModal('importReplay')}>
        调入复盘
      </button>
      <button type="button" className="btn btn-orange" onClick={() => state.openModal('saveLayout')}>
        保存布局
      </button>
      <button
        type="button"
        className={`btn btn-gold ${state.autoPlay ? 'is-on' : ''} ${canReplay ? '' : 'is-disabled'}`}
        onClick={() => state.toggleAutoPlay()}
        title={canReplay ? '自动播放复盘' : '暂无复盘记录'}
      >
        {state.autoPlay ? '暂停播放' : '自动播放'}
      </button>
      {state.replayIndex !== null && (
        <button type="button" className="btn btn-green" onClick={() => state.exitReplay()}>
          {state.replayOrigin === 'import' ? '返回布阵' : '返回对局'}
        </button>
      )}
    </div>
  )
}
