import { useEffect, useState } from 'react'
import { useJunqi } from '../store/gameStore'

export const TURN_SECONDS = 30

// 每回合 30 秒倒计时；超时自动跳过并计入跳过/超时次数
export function TurnClock() {
  const stage = useJunqi((state) => state.stage)
  const game = useJunqi((state) => state.game)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const handoff = useJunqi((state) => state.handoff)
  const modal = useJunqi((state) => state.modal)
  const turnStartedAt = useJunqi((state) => state.turnStartedAt)
  const strikes = useJunqi((state) => state.strikes)

  const turn = game?.turn ?? null
  const winner = game?.winner ?? null
  const count = turn === null ? 0 : (strikes[turn] ?? 0)
  const active =
    stage === 'play' &&
    game !== null &&
    winner === null &&
    replayIndex === null &&
    !handoff &&
    modal === 'none'

  const [remaining, setRemaining] = useState(TURN_SECONDS)

  useEffect(() => {
    setRemaining(TURN_SECONDS)
  }, [turn, turnStartedAt])

  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      setRemaining((value) => (value > 0 ? value - 1 : 0))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [active, turn, turnStartedAt])

  useEffect(() => {
    if (!active || remaining > 0) return
    useJunqi.getState().passTurn('timeout')
  }, [active, remaining])

  if (!active) return null

  return (
    <span
      className={`mode-chip turn-clock${remaining <= 10 ? ' urgent' : ''}`}
      title="每回合 30 秒；跳过与超时共用 5 次机会，累计 5 次判负"
    >
      思考 {remaining}s · 跳过/超时 {count}/5
    </span>
  )
}
