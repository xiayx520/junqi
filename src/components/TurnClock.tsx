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
  const volumes = useJunqi((state) => state.settings.volumes)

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
  const [now, setNow] = useState(() => Date.now())

  // 新回合开始时本地倒计时归零；渲染期按 key 重置，避免在 effect 中同步 setState
  const resetKey = `${turn}:${turnStartedAt}`
  const [lastResetKey, setLastResetKey] = useState(resetKey)
  if (lastResetKey !== resetKey) {
    setLastResetKey(resetKey)
    setRemaining(TURN_SECONDS)
  }

  // 联机模式直接由服务端截止时间与当前时钟推导剩余秒数
  const target = online ? (drawActive ? drawDeadline : deadline) : null
  const seconds = target !== null ? Math.max(0, Math.ceil((target - now) / 1000)) : remaining

  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      if (online) {
        setNow(Date.now())
      } else {
        setRemaining((value) => (value > 0 ? value - 1 : 0))
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [active, online])

  useEffect(() => {
    if (!active || online || seconds > 0) return
    useJunqi.getState().passTurn('timeout')
  }, [active, online, seconds])

  // 思考时间最后 10 秒每秒播放一次倒计时提示；求和确认倒计时不播放
  useEffect(() => {
    if (!active || drawActive || seconds > 10 || seconds <= 0) return
    playSound('timer', { sound: soundOn, volumes })
  }, [active, drawActive, seconds, soundOn, volumes])

  if (!active) return null

  return (
    <span
      className={`mode-chip turn-clock${seconds <= (drawActive ? 5 : 10) ? ' urgent' : ''}`}
      title={
        drawActive
          ? `求和确认 ${DRAW_SECONDS} 秒，不影响本回合剩余思考时间`
          : '每回合 30 秒；跳过与超时共用 5 次机会，累计 5 次判负'
      }
    >
      {drawActive
        ? `求和确认 ${seconds}s`
        : `思考 ${seconds}s · 跳过/超时 ${count}/5`}
    </span>
  )
}
