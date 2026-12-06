import { cloneGame } from './engine.ts'
import type { GameState } from './types.ts'

/**
 * 合并联机快照时间线。
 * 只有走子、出局或胜负变化才追加新步骤；超时与跳过只推进回合，
 * 棋盘和步数都没有变化，不能追加沿用上一步 record 的快照，否则战报会重复显示。
 */
export const mergeOnlineTimeline = (
  timeline: GameState[],
  incoming: GameState,
): GameState[] => {
  if (timeline.length === 0) return [cloneGame(incoming)]
  const last = timeline[timeline.length - 1]
  const eliminatedChanged = ([0, 1, 2, 3] as const).some(
    (seat) => incoming.eliminated[seat] !== last.eliminated[seat],
  )
  const changed =
    incoming.moveCount !== last.moveCount ||
    incoming.winner !== last.winner ||
    eliminatedChanged
  return changed
    ? [...timeline, cloneGame(incoming)]
    : [...timeline.slice(0, -1), cloneGame(incoming)]
}
