import { materialEval } from './aiEval.ts'
import { teamOf } from './pieces.ts'
import type { Board, GameState, Seat, Team } from './types.ts'

// 剩余棋子数量低于该值时进入残局模式
export const ENDGAME_TOTAL_PIECES = 18

// 残局模式使用更强但更耗时的搜索参数；计算在 Web Worker 中执行
export const ENDGAME = {
  heuristicSamples: 12,
  shallowSamples: 8,
  shallowTopMoves: 10,
  shallowReplies: 5,
  mctsDeterminizations: 48,
  mctsRolloutDepth: 32,
  mctsMaxIterations: 6000,
} as const

export const countPieces = (board: Board): number => {
  let total = 0
  Object.values(board).forEach((piece) => {
    if (piece) total += 1
  })
  return total
}

export const isEndgame = (game: GameState): boolean =>
  countPieces(game.board) <= ENDGAME_TOTAL_PIECES

// 残局评估：在子力基础上强化工兵拆雷与残局防守价值
export const endgameEval = (board: Board, seat: Seat, teams?: Record<Seat, Team>): number => {
  const base = materialEval(board, seat, teams)
  const team = teams?.[seat] ?? teamOf(seat)
  let ownEngineers = 0
  let enemyMines = 0
  let ownMines = 0
  let enemyEngineers = 0

  Object.values(board).forEach((piece) => {
    if (!piece) return
    const own = (teams?.[piece.owner] ?? teamOf(piece.owner)) === team
    if (piece.type === 'engineer') {
      if (own) ownEngineers += 1
      else enemyEngineers += 1
    }
    if (piece.type === 'mine') {
      if (own) ownMines += 1
      else enemyMines += 1
    }
  })

  let bonus = 0
  // 敌方还有地雷时，己方工兵价值上升；没有工兵则明显吃亏
  if (enemyMines > 0) {
    bonus += ownEngineers * 3
    if (ownEngineers === 0) bonus -= enemyMines * 4
  }
  // 对方没有工兵时，己方剩余地雷更难被拆除
  if (ownMines > 0 && enemyEngineers === 0) bonus += ownMines * 2
  return base + bonus
}
