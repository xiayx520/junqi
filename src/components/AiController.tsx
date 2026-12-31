import { useEffect } from 'react'
import { AI_MOVE_DELAY_MS, HUMAN_SEAT } from '../game/ai'
import { useJunqi } from '../store/gameStore'

// 单机模式：监听回合变化，轮到电脑时延迟触发一步自动行棋
export function AiController() {
  const stage = useJunqi((state) => state.stage)
  const mode = useJunqi((state) => state.settings.mode)
  const turn = useJunqi((state) => state.game?.turn ?? null)
  const moveCount = useJunqi((state) => state.game?.moveCount ?? 0)
  const winner = useJunqi((state) => state.game?.winner ?? null)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const handoff = useJunqi((state) => state.handoff)
  const paused = useJunqi((state) => state.paused)
  const modal = useJunqi((state) => state.modal)

  useEffect(() => {
    if (
      stage !== 'play' ||
      mode !== 'ai' ||
      replayIndex !== null ||
      handoff ||
      paused ||
      modal !== 'none' ||
      winner !== null ||
      turn === null ||
      turn === HUMAN_SEAT
    ) {
      return
    }
    const timer = window.setTimeout(() => {
      useJunqi.getState().runAiTurn()
    }, AI_MOVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [stage, mode, replayIndex, handoff, paused, modal, winner, turn, moveCount])

  return null
}
