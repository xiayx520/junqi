import { memo, useEffect } from 'react'
import { useJunqi } from '../store/gameStore'

export const StepPanel = memo(function StepPanel() {
  const timelineLength = useJunqi((state) => state.timeline.length)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const stage = useJunqi((state) => state.stage)
  const autoPlay = useJunqi((state) => state.autoPlay)
  const setReplayIndex = useJunqi((state) => state.setReplayIndex)
  const max = Math.max(0, timelineLength - 1)
  const displayIndex = replayIndex ?? max
  const canReplay = stage === 'end'

  useEffect(() => {
    if (!autoPlay || replayIndex === null) return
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
  }, [autoPlay, replayIndex, timelineLength])

  // 对局结束后关闭结算弹窗但未点击「查看复盘」时，不展示复盘步数框
  if (stage === 'end' && replayIndex === null) return null

  return (
    <div className="step-panel">
      <div className="step-top">
        <span className="step-label">步 数</span>
        <span className="step-count">
          {displayIndex} / {max}
        </span>
      </div>
      {canReplay ? (
        <div className="step-controls">
          <button
            type="button"
            className="step-arrow"
            onClick={() => setReplayIndex(displayIndex - 1)}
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
            onChange={(event) => setReplayIndex(Number(event.target.value))}
            aria-label="复盘步数"
          />
          <button
            type="button"
            className="step-arrow"
            onClick={() => setReplayIndex(displayIndex + 1)}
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
})