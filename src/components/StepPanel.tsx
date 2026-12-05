import { useEffect } from 'react'
import { useJunqi } from '../store/gameStore'

export function StepPanel() {
  const state = useJunqi()
  const max = Math.max(0, state.timeline.length - 1)
  const displayIndex = state.replayIndex ?? max
  const canReplay = state.stage === 'end'

  useEffect(() => {
    if (!state.autoPlay || state.replayIndex === null) return
    const timer = window.setTimeout(() => {
      const current = useJunqi.getState()
      if (current.replayIndex === null) return
      if (current.replayIndex >= current.timeline.length - 1) {
        current.setAutoPlay(false)
        return
      }
      current.setReplayIndex(current.replayIndex + 1)
    }, 820)
    return () => window.clearTimeout(timer)
  }, [state.autoPlay, state.replayIndex, state.timeline.length])

  return (
    <div className="step-panel">
      <div className="step-top">
        <span className="step-label">步 数</span>
        <span className="step-count">
          {displayIndex} / {max}
        </span>
        {state.replayIndex !== null && (
          <button type="button" className="step-live" onClick={() => state.exitReplay()}>
            {state.replayOrigin === 'import' ? '返回布阵' : '返回对局'}
          </button>
        )}
      </div>
      {canReplay ? (
        <div className="step-controls">
          <button
            type="button"
            className="step-arrow"
            onClick={() => state.setReplayIndex(displayIndex - 1)}
            disabled={displayIndex <= 0}
            aria-label="上一步"
          >
            ‹
          </button>
          <input
            className="step-slider"
            type="range"
            min={0}
            max={max}
            value={displayIndex}
            disabled={max === 0}
            onChange={(event) => state.setReplayIndex(Number(event.target.value))}
            aria-label="复盘步数"
          />
          <button
            type="button"
            className="step-arrow"
            onClick={() => state.setReplayIndex(displayIndex + 1)}
            disabled={displayIndex >= max}
            aria-label="下一步"
          >
            ›
          </button>
        </div>
      ) : (
        <p className="step-locked">对局结束后可查看复盘</p>
      )}
    </div>
  )
}
