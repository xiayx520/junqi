import { useEffect } from 'react'
import { AI_MOVE_DELAY_MS, HUMAN_SEAT } from '../game/ai'
import { AI_MAX_RETRIES, useJunqi } from '../store/gameStore'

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
  const aiRetryCount = useJunqi((state) => state.aiRetryCount)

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
      turn === HUMAN_SEAT ||
      aiRetryCount >= AI_MAX_RETRIES
    ) {
      return
    }
    // 失败后按重试次数退避延迟重新调度，达到上限后由 store 提示玩家
    const delay = AI_MOVE_DELAY_MS * (aiRetryCount + 1)
    const timer = window.setTimeout(() => {
      useJunqi.getState().runAiTurn()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [stage, mode, replayIndex, handoff, paused, modal, winner, turn, moveCount, aiRetryCount])

  return null
}
