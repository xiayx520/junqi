import { useState } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { useJunqi } from '../store/gameStore'
import { useIsMobile } from '../ui/responsive.ts'

export function SideActions() {
  const state = useJunqi()
  const isMobile = useIsMobile()
  const markHint = isMobile ? '长按棋子背面可添加标记' : '右键棋子背面可添加标记'
  const [confirmSurrender, setConfirmSurrender] = useState(false)

  // 回合或阶段变化时取消投降确认：渲染期按 key 重置，避免在 effect 中同步 setState
  const confirmKey = `${state.stage}:${state.game?.turn ?? ''}`
  const [lastConfirmKey, setLastConfirmKey] = useState(confirmKey)
  if (lastConfirmKey !== confirmKey) {
    setLastConfirmKey(confirmKey)
    setConfirmSurrender(false)
  }

  if (state.settings.mode === 'online') {
    // 旁观者不参与布阵、行棋与新局准备，但结算后仍可查看复盘
    if (state.spectating && state.stage !== 'end') return null
    if (state.stage === 'setup') {
      if (state.mySeat !== null && state.confirmed[state.mySeat]) {
        return (
          <div className="side-actions">
            <span className="online-wait-chip">已提交阵型，等待其他玩家…</span>
            <button type="button" className="btn btn-orange" onClick={() => state.cancelDispatch()}>
              取消调度
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => state.openModal('online')}>
              房间 {state.roomId}
            </button>
          </div>
        )
      }
      return (
        <div className="side-actions">
          <button type="button" className="btn btn-orange" onClick={() => state.completeSetup()}>
            完成调度
          </button>
          <button
            type="button"
            className="btn btn-orange"
            onClick={() => state.openModal('importLayout')}
          >
            调入布局
          </button>
          <button type="button" className="btn btn-orange" onClick={() => state.saveLayoutToFile()}>
            保存布局
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => state.openModal('online')}>
            房间 {state.roomId}
          </button>
        </div>
      )
    }

    if (state.stage === 'play') {
      if (state.roomStatus !== 'play' || state.mySeat === null || state.game?.winner != null) {
        return null
      }
      const turnSeat = state.game?.turn ?? null
      const turnInfo = turnSeat === null ? null : state.roomSeats[turnSeat]
      // 轮到他家行动时，如果对方掉线，直接给出 AI 代管入口
      if (
        turnSeat !== null &&
        turnSeat !== state.mySeat &&
        turnInfo !== null &&
        !turnInfo.connected &&
        !state.game?.eliminated[turnSeat] &&
        !state.game?.eliminated[state.mySeat] &&
        (state.roomDuel || turnSeat % 2 === state.mySeat % 2)
      ) {
        return (
          <div className="side-actions">
            <span className="online-wait-chip">
              {turnInfo.name} 掉线，等待重连或开启 AI 代管
            </span>
            <button
              type="button"
              className={`btn ${state.takeover[turnSeat] ? 'btn-orange' : 'btn-green'}`}
              onClick={() => state.onlineTakeover(turnSeat, !state.takeover[turnSeat])}
            >
              {state.takeover[turnSeat] ? '取消 AI 代管' : '开启 AI 代管'}
            </button>
          </div>
        )
      }
      if (turnSeat !== state.mySeat) {
        return state.settings.visibility !== 'open' ? (
          <div className="side-actions">
            <span className="mark-hint">{markHint}</span>
          </div>
        ) : null
      }
      return (
        <div className="side-actions play-actions">
          <button type="button" className="btn btn-gold" onClick={() => state.passTurn('skip')}>
            跳过
          </button>
          <button type="button" className="btn btn-green" onClick={() => state.requestDraw()}>
            求和
          </button>
          <button
            type="button"
            className="btn btn-orange"
            onClick={() => {
              if (!confirmSurrender) {
                setConfirmSurrender(true)
                return
              }
              state.surrender()
            }}
          >
            {confirmSurrender ? '确认投降' : '投降'}
          </button>
          {state.settings.visibility !== 'open' && (
            <span className="mark-hint">{markHint}</span>
          )}
        </div>
      )
    }

    const replaying = state.replayIndex !== null
    return (
      <div className="side-actions">
        <button type="button" className="btn btn-orange" onClick={() => state.openModal('online')}>
          联机房间
        </button>
        {!state.spectating && (
          <button type="button" className="btn btn-orange" onClick={() => state.openModal('saveLayout')}>
            保存布局
          </button>
        )}
        {replaying ? (
          <button
            type="button"
            className={`btn btn-gold ${state.autoPlay ? 'is-on' : ''}`}
            onClick={() => state.toggleAutoPlay()}
          >
            {state.autoPlay ? '暂停播放' : '自动播放'}
          </button>
        ) : (
          state.stage === 'end' && (
            <button type="button" className="btn btn-green" onClick={() => state.startReplay()}>
              查看复盘
            </button>
          )
        )}
        {state.roomStatus === 'end' && state.mySeat !== null && (
          state.restartVotes[state.mySeat] ? (
            <span className="online-wait-chip">已准备新局，等待其他玩家…</span>
          ) : (
            <button type="button" className="btn btn-green" onClick={() => state.onlineRestart()}>
              准备新局
            </button>
          )
        )}
      </div>
    )
  }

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

  if (state.stage === 'play') {
    if (state.handoff || state.replayIndex !== null || state.game?.winner != null) return null
    if (state.settings.mode === 'ai' && state.game?.turn !== HUMAN_SEAT) return null
    return (
      <div className="side-actions play-actions">
        <button type="button" className="btn btn-gold" onClick={() => state.passTurn('skip')}>
          跳过
        </button>
        <button type="button" className="btn btn-green" onClick={() => state.requestDraw()}>
          求和
        </button>
        <button
          type="button"
          className="btn btn-orange"
          onClick={() => {
            if (!confirmSurrender) {
              setConfirmSurrender(true)
              return
            }
            state.surrender()
          }}
        >
          {confirmSurrender ? '确认投降' : '投降'}
        </button>
        {state.settings.visibility !== 'open' && (
          <span className="mark-hint">{markHint}</span>
        )}
      </div>
    )
  }

  const canReplay = state.timeline.length > 1
  const replaying = state.replayIndex !== null
  return (
    <div className="side-actions">
      <button type="button" className="btn btn-orange" onClick={() => state.openModal('importReplay')}>
        调入复盘
      </button>
      <button type="button" className="btn btn-orange" onClick={() => state.openModal('saveLayout')}>
        保存布局
      </button>
      {replaying ? (
        <button
          type="button"
          className={`btn btn-gold ${state.autoPlay ? 'is-on' : ''} ${canReplay ? '' : 'is-disabled'}`}
          onClick={() => state.toggleAutoPlay()}
          title={canReplay ? '自动播放复盘' : '暂无复盘记录'}
        >
          {state.autoPlay ? '暂停播放' : '自动播放'}
        </button>
      ) : (
        <button type="button" className="btn btn-green" onClick={() => state.startReplay()}>
          查看复盘
        </button>
      )}
      <button type="button" className="btn btn-green" onClick={() => state.newGame()}>
        {replaying ? '新开一局' : '再来一局'}
      </button>
    </div>
  )
}
