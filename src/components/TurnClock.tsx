import { useEffect, useState } from 'react'
import { playSound } from '../lib/sound'
import { DRAW_SECONDS } from '../net/protocol'
import { useJunqi } from '../store/gameStore'

export const TURN_SECONDS = 30

// 每回合 30 秒倒计时；本地/单机由客户端触发超时，联机由服务端判定
export function TurnClock() {
  const stage = useJunqi((state) => state.stage)
  const game = useJunqi((state) => state.game)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const handoff = useJunqi((state) => state.handoff)
  const modal = useJunqi((state) => state.modal)
  const turnStartedAt = useJunqi((state) => state.turnStartedAt)
  const strikes = useJunqi((state) => state.strikes)
  const online = useJunqi((state) => state.settings.mode === 'online')
  const deadline = useJunqi((state) => state.turnDeadline)
  const drawRequester = useJunqi((state) => state.drawRequester)
  const drawDeadline = useJunqi((state) => state.drawDeadline)
  const soundOn = useJunqi((state) => state.settings.sound)

  const turn = game?.turn ?? null
  const winner = game?.winner ?? null
  const count = turn === null ? 0 : (strikes[turn] ?? 0)
  const drawActive = online && drawRequester !== null && drawDeadline !== null
  const active =
    stage === 'play' &&
    game !== null &&
    winner === null &&
    replayIndex === null &&
    !handoff &&
    (online ? drawActive || deadline !== null : modal === 'none')

  const [remaining, setRemaining] = useState(TURN_SECONDS)

  useEffect(() => {
    if (online) {
      if (drawActive) {
        setRemaining(Math.max(0, Math.ceil((drawDeadline - Date.now()) / 1000)))
      } else {
        setRemaining(deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : TURN_SECONDS)
      }
    } else {
      setRemaining(TURN_SECONDS)
    }
  }, [turn, turnStartedAt, online, deadline, drawActive, drawDeadline])

  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      if (online) {
        const target = drawActive ? drawDeadline : deadline
        setRemaining(target ? Math.max(0, Math.ceil((target - Date.now()) / 1000)) : 0)
      } else {
        setRemaining((value) => (value > 0 ? value - 1 : 0))
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [active, turn, turnStartedAt, online, deadline, drawActive, drawDeadline])

  useEffect(() => {
    if (!active || online || remaining > 0) return
    useJunqi.getState().passTurn('timeout')
  }, [active, online, remaining])

  // 思考时间最后 10 秒每秒播放一次倒计时提示；求和确认倒计时不播放
  useEffect(() => {
    if (!active || drawActive || remaining > 10 || remaining <= 0) return
    playSound('timer', soundOn)
  }, [active, drawActive, remaining, soundOn])

  if (!active) return null

  return (
    <span
      className={`mode-chip turn-clock${remaining <= (drawActive ? 5 : 10) ? ' urgent' : ''}`}
      title={
        drawActive
          ? `求和确认 ${DRAW_SECONDS} 秒，不影响本回合剩余思考时间`
          : '每回合 30 秒；跳过与超时共用 5 次机会，累计 5 次判负'
      }
    >
      {drawActive
        ? `求和确认 ${remaining}s`
        : `思考 ${remaining}s · 跳过/超时 ${count}/5`}
    </span>
  )
}
