import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildKeyEventIndex,
  findNextKeyStep,
  findPrevKeyStep,
  normalizeReplaySpeed,
  REPLAY_KEY_EVENT_LABELS,
  REPLAY_KEY_EVENT_TYPES,
  REPLAY_SPEEDS,
  replayStepDelay,
  type ReplayKeyEventType,
  type ReplaySpeed,
} from '../game/replayAnalysis'
import { useJunqi } from '../store/gameStore'

export const StepPanel = memo(function StepPanel() {
  const timeline = useJunqi((state) => state.timeline)
  const timelineLength = timeline.length
  const replayIndex = useJunqi((state) => state.replayIndex)
  const stage = useJunqi((state) => state.stage)
  const autoPlay = useJunqi((state) => state.autoPlay)
  const modal = useJunqi((state) => state.modal)
  const replaySpeed = normalizeReplaySpeed(useJunqi((state) => state.replaySpeed))
  const setReplayIndex = useJunqi((state) => state.setReplayIndex)
  const setReplaySpeed = useJunqi((state) => state.setReplaySpeed)
  const [keyType, setKeyType] = useState<ReplayKeyEventType>('capture')
  const pendingWrapFrame = useRef<number | null>(null)
  const max = Math.max(0, timelineLength - 1)
  const displayIndex = replayIndex ?? max
  const canReplay = stage === 'end'

  const keyEventIndex = useMemo(() => buildKeyEventIndex(timeline), [timeline])
  const keySteps = keyEventIndex[keyType]
  const prevKeyStep = findPrevKeyStep(keySteps, displayIndex)
  const nextKeyStep = findNextKeyStep(keySteps, displayIndex)
  // 只有一处关键事件且当前正停在该步时，前后循环目标都是自身，按钮保持禁用
  const canPrevKey = prevKeyStep !== null && prevKeyStep !== displayIndex
  const canNextKey = nextKeyStep !== null && nextKeyStep !== displayIndex

  useEffect(
    () => () => {
      if (pendingWrapFrame.current !== null) {
        window.cancelAnimationFrame(pendingWrapFrame.current)
      }
    },
    [],
  )

  const cancelPendingWrap = () => {
    if (pendingWrapFrame.current !== null) {
      window.cancelAnimationFrame(pendingWrapFrame.current)
      pendingWrapFrame.current = null
    }
  }

  /**
   * 循环向前回到较早的关键事件时，如果直接设置 replayIndex 会被当作“回退”而跳过走子动画；
   * 先落到目标步前一步，再在下一帧前进到目标步，让棋盘按正常前进方向重播该步的走子 / 战斗动画。
   */
  const jumpToKeyStep = (target: number) => {
    cancelPendingWrap()
    if (target >= displayIndex) {
      setReplayIndex(target)
      return
    }
    const preStep = Math.max(0, target - 1)
    setReplayIndex(preStep)
    pendingWrapFrame.current = window.requestAnimationFrame(() => {
      pendingWrapFrame.current = null
      const current = useJunqi.getState()
      if (current.stage === 'end' && current.replayIndex === preStep) {
        current.setReplayIndex(target)
      }
    })
  }

  useEffect(() => {
    if (!autoPlay || replayIndex === null || modal !== 'none') return
    const timer = window.setTimeout(() => {
      const current = useJunqi.getState()
      if (current.modal !== 'none' || current.replayIndex === null) return
      if (current.replayIndex >= current.timeline.length - 1) {
        current.setAutoPlay(false)
        return
      }
      current.setReplayIndex(current.replayIndex + 1, { keepAutoPlay: true })
    }, replayStepDelay(replaySpeed))
    return () => window.clearTimeout(timer)
  }, [autoPlay, replayIndex, timelineLength, replaySpeed, modal])

  // 对局结束后关闭结算弹窗但未点击「查看复盘」时，不展示复盘步数框
  if (stage === 'end' && replayIndex === null) return null

  return (
    <div className="step-panel">
      <div className="step-top">
        <span className="step-label">步数</span>
        <span className="step-count">
          {displayIndex} / {max}
        </span>
        {canReplay && (
          <div className="step-speeds" role="group" aria-label="播放速度">
            {REPLAY_SPEEDS.map((speed: ReplaySpeed) => (
              <button
                type="button"
                key={speed}
                className={`step-speed${replaySpeed === speed ? ' active' : ''}`}
                aria-pressed={replaySpeed === speed}
                aria-label={`播放速度 ${speed} 倍`}
                onClick={() => setReplaySpeed(speed)}
              >
                {speed}×
              </button>
            ))}
          </div>
        )}
      </div>
      {canReplay ? (
        <>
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
          <div className="step-keys" role="group" aria-label="关键事件类型">
            {REPLAY_KEY_EVENT_TYPES.map((type) => (
              <button
                type="button"
                key={type}
                data-key-type={type}
                className={`step-key-tab${keyType === type ? ' active' : ''}`}
                aria-pressed={keyType === type}
                onClick={() => setKeyType(type)}
              >
                {REPLAY_KEY_EVENT_LABELS[type]}
                <span className="step-key-count">{keyEventIndex[type].length}</span>
              </button>
            ))}
          </div>
          <div className="step-jumps">
            <button
              type="button"
              className="step-jump"
              onClick={() => {
                if (canPrevKey && prevKeyStep !== null) jumpToKeyStep(prevKeyStep)
              }}
              disabled={!canPrevKey}
              title={canPrevKey ? `跳到第 ${prevKeyStep} 步（循环）` : '暂无上一处关键事件'}
              aria-label="上一处关键事件"
            >
              ‹ 上一处
            </button>
            <button
              type="button"
              className="step-jump"
              onClick={() => {
                if (canNextKey && nextKeyStep !== null) jumpToKeyStep(nextKeyStep)
              }}
              disabled={!canNextKey}
              title={canNextKey ? `跳到第 ${nextKeyStep} 步（循环）` : '暂无下一处关键事件'}
              aria-label="下一处关键事件"
            >
              下一处 ›
            </button>
            <span className="step-hint" aria-hidden="true">
              ← → 步进 · 空格 播放
            </span>
          </div>
        </>
      ) : (
        <p className="step-locked">对局结束后可查看复盘</p>
      )}
    </div>
  )
})