import { memo } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { layoutsEqual } from '../game/setupEditing'
import { collectSetupIssues, useJunqi } from '../store/gameStore'

export const SetupBar = memo(function SetupBar() {
  const stage = useJunqi((state) => state.stage)
  const mode = useJunqi((state) => state.settings.mode)
  const spectating = useJunqi((state) => state.spectating)
  const roomId = useJunqi((state) => state.roomId)
  const roomStatus = useJunqi((state) => state.roomStatus)
  const mySeat = useJunqi((state) => state.mySeat)
  const handoff = useJunqi((state) => state.handoff)
  const setupSeat = useJunqi((state) => state.setupSeat)
  const profile = useJunqi((state) =>
    state.profiles.find((item) => item.seat === state.setupSeat),
  )
  const setupErrors = useJunqi((state) => state.setupErrors)
  const setupRisks = useJunqi((state) => state.setupRisks)
  const setupFocusNode = useJunqi((state) => state.setupFocusNode)
  const setupBaseline = useJunqi((state) => state.setupBaseline)
  const currentLayout = useJunqi((state) => state.layouts[state.setupSeat])
  const historyPast = useJunqi((state) => state.setupHistory.past.length)
  const historyFuture = useJunqi((state) => state.setupHistory.future.length)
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
  const undoSetup = useJunqi((state) => state.undoSetup)
  const redoSetup = useJunqi((state) => state.redoSetup)
  const restoreSetupBaseline = useJunqi((state) => state.restoreSetupBaseline)
  const focusNextSetupIssue = useJunqi((state) => state.focusNextSetupIssue)
  const randomizeSetup = useJunqi((state) => state.randomizeSetup)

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
  const editable =
    !handoff &&
    (online
      ? roomStatus === 'setup' && mySeat !== null && mySeat === setupSeat && !submitted
      : mode !== 'ai' || setupSeat === HUMAN_SEAT)
  const hasError = setupErrors.length > 0
  const issues = collectSetupIssues(setupErrors, setupRisks)
  const currentIssue =
    issues.find((issue) => issue.nodeId === setupFocusNode) ?? issues[0] ?? null
  const errorMessage = currentIssue?.message ?? setupErrors[0]?.message ?? ''
  const currentRisk =
    setupRisks.find((risk) => setupFocusNode && risk.nodeIds.includes(setupFocusNode)) ??
    setupRisks[0] ??
    null
  const atBaseline =
    !setupBaseline || !currentLayout || layoutsEqual(currentLayout, setupBaseline)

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
        {!submitted && (
          <div className="setup-actions" role="group" aria-label="布阵编辑">
            <button
              type="button"
              className="setup-action-btn"
              disabled={!editable || historyPast === 0}
              onClick={() => undoSetup()}
              title="撤销上一步布阵调整"
            >
              撤销
            </button>
            <button
              type="button"
              className="setup-action-btn"
              disabled={!editable || historyFuture === 0}
              onClick={() => redoSetup()}
              title="重做上一步布阵调整"
            >
              重做
            </button>
            <button
              type="button"
              className="setup-action-btn"
              disabled={!editable || atBaseline}
              onClick={() => restoreSetupBaseline()}
              title="恢复进入布阵时的阵型"
              aria-label="恢复进入布阵时的阵型"
            >
              恢复初始
            </button>
            <button
              type="button"
              className="setup-action-btn"
              disabled={!editable}
              onClick={() => randomizeSetup()}
              title="随机生成当前阵型"
            >
              随机布阵
            </button>
          </div>
        )}
        {hasError && (
          <div className="setup-issue is-error" role="status">
            <span className="setup-issue-text" title={errorMessage}>
              {errorMessage}
            </span>
            {issues.length > 1 && (
              <button
                type="button"
                className="setup-issue-btn"
                onClick={() => focusNextSetupIssue()}
              >
                下一处问题
              </button>
            )}
          </div>
        )}
        {!hasError && editable && currentRisk && (
          <div className="setup-issue is-risk" role="status">
            <button
              type="button"
              className="setup-risk-btn"
              onClick={() => focusNextSetupIssue()}
              title="点击定位相关棋子"
            >
              阵型风险 {setupRisks.length} 项
            </button>
            <span className="setup-issue-text" title={currentRisk.message}>
              {currentRisk.message}
            </span>
          </div>
        )}
        <span className="setup-hint">
          {online
            ? duelPair
              ? submitted
                ? `已形成对位双人，等待对方完成调度（${submittedCount}/2）`
                : '已形成对位双人，双方完成调度后自动开始双人对战'
              : submitted
                ? `已提交 ${submittedCount}/4，等待其他玩家完成调度`
                : '点击或拖拽两枚棋子交换位置，完成后点击完成调度'
            : mode === 'ai'
              ? '电脑已自动布阵，点击或拖拽棋子调整你的阵型'
              : '点击两枚棋子交换位置，也可直接拖拽棋子交换'}
        </span>
      </div>
    </div>
  )
})