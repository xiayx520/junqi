import { cloneGame } from './engine.ts'
import type { GameState } from './types.ts'

/**
 * 合并联机快照时间线。
 * 走子、跳过、超时、出局或胜负变化都代表一次操作，需要追加新步骤：
 * 服务端终局下发的回放时间线按操作逐条追加，客户端必须保持相同步号，
 * 否则多次跳过会被归入同一步，复盘中挤在一起。
 * 聊天、观战等不改变局面的重复快照仍替换最后一步，避免时间线无限增长；
 * 战报按走子记录序号去重，沿用上一步 record 的快照不会重复显示走子。
 */
export const mergeOnlineTimeline = (
  timeline: GameState[],
  incoming: GameState,
  sameRoom = true,
): GameState[] => {
  // 只有同一联机房间的连续快照才增量合并；切换房间 / 本地对局时使用快照首帧重建
  if (!sameRoom || timeline.length === 0) return [cloneGame(incoming)]
  const last = timeline[timeline.length - 1]
  const eliminatedChanged = ([0, 1, 2, 3] as const).some(
    (seat) => incoming.eliminated[seat] !== last.eliminated[seat],
  )
  const changed =
    incoming.moveCount !== last.moveCount ||
    incoming.turn !== last.turn ||
    incoming.winner !== last.winner ||
    eliminatedChanged
  return changed
    ? [...timeline, cloneGame(incoming)]
    : [...timeline.slice(0, -1), cloneGame(incoming)]
}
