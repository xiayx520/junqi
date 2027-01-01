import { memo, useRef, useState } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { useJunqi } from '../store/gameStore'
import { useIsMobile } from '../ui/responsive.ts'

// 进入投降二次确认后的冷却期：冷却期内再次点击不直接执行，避免双击绕过确认
const SURRENDER_CONFIRM_COOLDOWN_MS = 400

export const SideActions = memo(function SideActions() {
  const isMobile = useIsMobile()
  const markHint = isMobile ? '长按棋子背面可添加标记' : '右键棋子背面可添加标记'
  const [confirmSurrender, setConfirmSurrender] = useState(false)
  const confirmEnteredAt = useRef(0)

  const mode = useJunqi((state) => state.settings.mode)
  const visibility = useJunqi((state) => state.settings.visibility)
  const spectating = useJunqi((state) => state.spectating)
  const stage = useJunqi((state) => state.stage)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const replayOrigin = useJunqi((state) => state.replayOrigin)
  const autoPlay = useJunqi((state) => state.autoPlay)
  const mySeat = useJunqi((state) => state.mySeat)
  const roomId = useJunqi((state) => state.roomId)
  const roomStatus = useJunqi((state) => state.roomStatus)
  const roomDuel = useJunqi((state) => state.roomDuel)
  const turnSeat = useJunqi((state) => state.game?.turn ?? null)
  const gameSettled = useJunqi((state) => state.game?.winner != null)
  const mySeatConfirmed = useJunqi(
    (state) => state.mySeat !== null && Boolean(state.confirmed[state.mySeat]),
  )
  const mySeatEliminated = useJunqi((state) =>
    state.mySeat !== null ? Boolean(state.game?.eliminated[state.mySeat]) : false,
  )
  const turnInfo = useJunqi((state) => (turnSeat === null ? null : state.roomSeats[turnSeat]))
  const turnEliminated = useJunqi((state) =>
    turnSeat !== null ? Boolean(state.game?.eliminated[turnSeat]) : false,
  )
  const turnTakeoverOn = useJunqi((state) =>
    turnSeat !== null ? Boolean(state.takeover[turnSeat]) : false,
  )
  const restartVoted = useJunqi((state) =>
    state.mySeat !== null && Boolean(state.restartVotes[state.mySeat]),
  )
  const handoffKind = useJunqi((state) => state.handoff?.kind ?? null)
  const canReplayTimeline = useJunqi((state) => state.timeline.length > 1)

  const cancelDispatch = useJunqi((state) => state.cancelDispatch)
  const openModal = useJunqi((state) => state.openModal)
  const completeSetup = useJunqi((state) => state.completeSetup)
  const saveLayoutToFile = useJunqi((state) => state.saveLayoutToFile)
  const onlineTakeover = useJunqi((state) => state.onlineTakeover)
  const passTurn = useJunqi((state) => state.passTurn)
  const requestDraw = useJunqi((state) => state.requestDraw)
  const surrender = useJunqi((state) => state.surrender)
  const handleSurrenderClick = () => {
    if (!confirmSurrender) {
      setConfirmSurrender(true)
      confirmEnteredAt.current = Date.now()
      return
    }
    if (Date.now() - confirmEnteredAt.current < SURRENDER_CONFIRM_COOLDOWN_MS) return
    // 被步数限制等规则拒绝时，复位二次确认态，避免按钮停留在「确认投降」
    const accepted = surrender()
    if (!accepted) {
      setConfirmSurrender(false)
      confirmEnteredAt.current = 0
    }
  }
  const toggleAutoPlay = useJunqi((state) => state.toggleAutoPlay)
  const startReplay = useJunqi((state) => state.startReplay)
  const exitReplay = useJunqi((state) => state.exitReplay)
  const onlineRestart = useJunqi((state) => state.onlineRestart)
  const newGame = useJunqi((state) => state.newGame)

  // 回合或阶段变化时取消投降确认：渲染期按 key 重置，避免在 effect 中同步 setState
  const confirmKey = `${stage}:${turnSeat ?? ''}`
  const [lastConfirmKey, setLastConfirmKey] = useState(confirmKey)
  if (lastConfirmKey !== confirmKey) {
    setLastConfirmKey(confirmKey)
    setConfirmSurrender(false)
    confirmEnteredAt.current = 0
  }

  if (mode === 'online') {
    // 旁观者不参与布阵、行棋与新局准备，但结算后仍可查看复盘
    if (spectating && stage !== 'end') return null
    if (stage === 'setup') {
      if (mySeat !== null && mySeatConfirmed) {
        return (
          <div className="side-actions">
            <span className="online-wait-chip">已提交阵型，等待其他玩家…</span>
            <button type="button" className="btn btn-orange" onClick={() => cancelDispatch()}>
              取消调度
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => openModal('online')}>
              房间 {roomId}
            </button>
          </div>
        )
      }
      return (
        <div className="side-actions">
          <button type="button" className="btn btn-orange" onClick={() => completeSetup()}>
            完成调度
          </button>
          <button
            type="button"
            className="btn btn-orange"
            onClick={() => openModal('importLayout')}
          >
            调入布局
          </button>
          <button type="button" className="btn btn-orange" onClick={() => saveLayoutToFile()}>
            保存布局
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => openModal('online')}>
            房间 {roomId}
          </button>
        </div>
      )
    }

    if (stage === 'play') {
      if (roomStatus !== 'play' || mySeat === null || gameSettled) {
        return null
      }
      // 轮到他家行动时，如果对方掉线，直接给出 AI 代管入口
      if (
        turnSeat !== null &&
        turnSeat !== mySeat &&
        turnInfo !== null &&
        !turnInfo.connected &&
        !turnEliminated &&
        !mySeatEliminated &&
        (roomDuel || turnSeat % 2 === mySeat % 2)
      ) {
        return (
          <div className="side-actions">
            <span className="online-wait-chip">
              {turnInfo.name} 掉线，等待重连或开启 AI 代管
            </span>
            <button
              type="button"
              className={`btn ${turnTakeoverOn ? 'btn-orange' : 'btn-green'}`}
              onClick={() => turnSeat !== null && onlineTakeover(turnSeat, !turnTakeoverOn)}
            >
              {turnTakeoverOn ? '取消 AI 代管' : '开启 AI 代管'}
            </button>
          </div>
        )
      }
      if (turnSeat !== mySeat) {
        return visibility !== 'open' ? (
          <div className="side-actions">
            <span className="mark-hint">{markHint}</span>
          </div>
        ) : null
      }
      return (
        <div className="side-actions play-actions">
          <button type="button" className="btn btn-gold" onClick={() => passTurn('skip')}>
            跳过
          </button>
          <button type="button" className="btn btn-green" onClick={() => requestDraw()}>
            求和
          </button>
          <button
            type="button"
            className="btn btn-orange"
            onClick={handleSurrenderClick}
          >
            {confirmSurrender ? '确认投降' : '投降'}
          </button>
          {visibility !== 'open' && (
            <span className="mark-hint">{markHint}</span>
          )}
        </div>
      )
    }

    const replaying = replayIndex !== null
    return (
      <div className="side-actions">
        <button type="button" className="btn btn-orange" onClick={() => openModal('online')}>
          联机房间
        </button>
        {!spectating && !replaying && (
          <button type="button" className="btn btn-orange" onClick={() => openModal('saveLayout')}>
            保存布局
          </button>
        )}
        {replaying ? (
          <>
            <button
              type="button"
              className={`btn btn-gold ${autoPlay ? 'is-on' : ''} ${canReplayTimeline ? '' : 'is-disabled'}`}
              onClick={() => toggleAutoPlay()}
              disabled={!canReplayTimeline}
              title={canReplayTimeline ? '自动播放复盘' : '暂无复盘记录'}
            >
              {autoPlay ? '暂停播放' : '自动播放'}
            </button>
            {replayOrigin === 'live' && (
              <button type="button" className="btn btn-orange" onClick={() => exitReplay()}>
                退出复盘
              </button>
            )}
          </>
        ) : (
          stage === 'end' && (
            <button type="button" className="btn btn-green" onClick={() => startReplay()}>
              查看复盘
            </button>
          )
        )}
        {roomStatus === 'end' && mySeat !== null && (
          restartVoted ? (
            <span className="online-wait-chip">已准备新局，等待其他玩家…</span>
          ) : (
            <button type="button" className="btn btn-green" onClick={() => onlineRestart()}>
              准备新局
            </button>
          )
        )}
      </div>
    )
  }

  if (stage === 'setup') {
    // 完成调度后进入交接等待，四个调度功能隐藏，只保留取消调度
    if (handoffKind === 'setup') {
      return (
        <div className="side-actions">
          <button type="button" className="btn btn-orange" onClick={() => cancelDispatch()}>
            取消调度
          </button>
        </div>
      )
    }
    return (
      <div className="side-actions">
        <button type="button" className="btn btn-orange" onClick={() => completeSetup()}>
          完成调度
        </button>
        <button type="button" className="btn btn-orange" onClick={() => openModal('importLayout')}>
          调入布局
        </button>
        <button type="button" className="btn btn-orange" onClick={() => saveLayoutToFile()}>
          保存布局
        </button>
        <button type="button" className="btn btn-orange" onClick={() => openModal('importReplay')}>
          调入复盘
        </button>
      </div>
    )
  }

  if (stage === 'play') {
    if (handoffKind !== null || replayIndex !== null || gameSettled) return null
    if (mode === 'ai' && turnSeat !== HUMAN_SEAT) return null
    return (
      <div className="side-actions play-actions">
        <button type="button" className="btn btn-gold" onClick={() => passTurn('skip')}>
          跳过
        </button>
        <button type="button" className="btn btn-green" onClick={() => requestDraw()}>
          求和
        </button>
        <button
          type="button"
          className="btn btn-orange"
          onClick={handleSurrenderClick}
        >
          {confirmSurrender ? '确认投降' : '投降'}
        </button>
        {visibility !== 'open' && (
          <span className="mark-hint">{markHint}</span>
        )}
      </div>
    )
  }

  const canReplay = canReplayTimeline
  const replaying = replayIndex !== null
  return (
    <div className="side-actions">
      <button type="button" className="btn btn-orange" onClick={() => openModal('importReplay')}>
        调入复盘
      </button>
      {!replaying && (
        <button type="button" className="btn btn-orange" onClick={() => openModal('saveLayout')}>
          保存布局
        </button>
      )}
      {replaying ? (
        <>
          <button
            type="button"
            className={`btn btn-gold ${autoPlay ? 'is-on' : ''} ${canReplay ? '' : 'is-disabled'}`}
            onClick={() => toggleAutoPlay()}
            disabled={!canReplay}
            title={canReplay ? '自动播放复盘' : '暂无复盘记录'}
          >
            {autoPlay ? '暂停播放' : '自动播放'}
          </button>
          {/* 归档 / 导入复盘用「新开一局」回布阵即可；实时复盘退出后回到本局结算棋盘 */}
          {replayOrigin === 'live' && (
            <button type="button" className="btn btn-orange" onClick={() => exitReplay()}>
              退出复盘
            </button>
          )}
        </>
      ) : (
        <button type="button" className="btn btn-green" onClick={() => startReplay()}>
          查看复盘
        </button>
      )}
      <button type="button" className="btn btn-green" onClick={() => newGame()}>
        {replaying ? '新开一局' : '再来一局'}
      </button>
    </div>
  )
})