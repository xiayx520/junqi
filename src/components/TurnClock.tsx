import { useEffect, useState } from 'react'
import { playSound } from '../lib/sound'
import { DRAW_SECONDS } from '../net/protocol'
import { useJunqi } from '../store/gameStore'

export const TURN_SECONDS = 30
const TURN_MS = TURN_SECONDS * 1000

// 每回合 30 秒倒计时；本地/单机由客户端触发超时，联机由服务端判定
export function TurnClock() {
  const stage = useJunqi((state) => state.stage)
  const game = useJunqi((state) => state.game)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const handoff = useJunqi((state) => state.handoff)
  const modal = useJunqi((state) => state.modal)
  const turnStartedAt = useJunqi((state) => state.turnStartedAt)
  const paused = useJunqi((state) => state.paused)
  const pausedAt = useJunqi((state) => state.pausedAt)
  const strikes = useJunqi((state) => state.strikes)
  const online = useJunqi((state) => state.settings.mode === 'online')
  const deadline = useJunqi((state) => state.turnDeadline)
  const drawRequester = useJunqi((state) => state.drawRequester)
  const drawDeadline = useJunqi((state) => state.drawDeadline)
  const soundOn = useJunqi((state) => state.settings.sound)
  const countdownVolume = useJunqi((state) => state.settings.volumes.countdown)

  const turn = game?.turn ?? null
  const winner = game?.winner ?? null
  const count = turn === null ? 0 : (strikes[turn] ?? 0)
  const drawActive = online && drawRequester !== null && drawDeadline !== null
  const localPaused = !online && paused
  const active =
    stage === 'play' &&
    game !== null &&
    winner === null &&
    replayIndex === null &&
    !handoff &&
    (online ? drawActive || deadline !== null : modal === 'none')

  const [now, setNow] = useState(() => Date.now())

  // 本地倒计时由 turnStartedAt 与当前时钟推导，暂停时改用 pausedAt 冻结剩余秒数
  useEffect(() => {
    if (!active || localPaused) return
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [active, localPaused])

  // 联机模式直接由服务端截止时间推导；本地模式结合暂停时间推导
  const effectiveNow = localPaused && pausedAt !== null ? pausedAt : now
  const localSeconds = Math.max(
    0,
    Math.ceil((TURN_MS - Math.max(0, effectiveNow - turnStartedAt)) / 1000),
  )
  const target = online ? (drawActive ? drawDeadline : deadline) : null
  const seconds = target !== null ? Math.max(0, Math.ceil((target - now) / 1000)) : localSeconds

  useEffect(() => {
    if (!active || online || localPaused || seconds > 0) return
    useJunqi.getState().passTurn('timeout')
  }, [active, online, localPaused, seconds])

  // 思考时间最后 10 秒每秒播放一次倒计时提示；暂停与求和确认倒计时不播放
  useEffect(() => {
    if (!active || localPaused || drawActive || seconds > 10 || seconds <= 0) return
    playSound('timer', { sound: soundOn, volumes: useJunqi.getState().settings.volumes })
  }, [active, localPaused, drawActive, seconds, soundOn, countdownVolume])

  if (!active) return null

  return (
    <span
      className={`mode-chip turn-clock${localPaused ? ' paused' : ''}${
        !localPaused && seconds <= (drawActive ? 5 : 10) ? ' urgent' : ''
      }`}
      title={
        localPaused
          ? '本地对局已暂停：回合计时与电脑思考均已冻结'
          : drawActive
            ? `求和确认 ${DRAW_SECONDS} 秒，不影响本回合剩余思考时间`
            : '每回合 30 秒；跳过与超时共用 5 次机会，累计 5 次判负'
      }
    >
      {localPaused
        ? `已暂停 · 剩余 ${seconds}s`
        : drawActive
          ? `求和确认 ${seconds}s`
          : `思考 ${seconds}s · 跳过/超时 ${count}/5`}
    </span>
  )
}
