import { roadNeighbors } from './moves.ts'
import { materialEval, PIECE_VALUE } from './aiEval.ts'
import { DEFAULT_AI_TUNING, type AiTuning } from './aiTuning.ts'
import { teamOf } from './pieces.ts'
import type { Board, GameState, Seat, Team } from './types.ts'

export const countPieces = (board: Board): number => {
  let total = 0
  Object.values(board).forEach((piece) => {
    if (piece) total += 1
  })
  return total
}

// 可移动棋子数：军旗与地雷不能移动，不参与残局知识触发，避免四家各留 1 旗 + 3 雷时窗口被压到极窄
export const countMovablePieces = (board: Board): number => {
  let total = 0
  Object.values(board).forEach((piece) => {
    if (piece && piece.type !== 'flag' && piece.type !== 'mine') total += 1
  })
  return total
}

// 残局知识 / 残局阶段按可移动棋子数触发；极小残局精确搜索的触发在 aiEndgameSearch.ts 中独立判断
export const isEndgame = (
  game: GameState,
  tuning?: Partial<AiTuning>,
): boolean =>
  countMovablePieces(game.board) <=
  (tuning?.endgameKnowledgeMaxMovablePieces ?? DEFAULT_AI_TUNING.endgameKnowledgeMaxMovablePieces)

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

// 残局评估：在子力基础上强化工兵拆雷、残局防守与守旗棋子动态价值
export const endgameEval = (
  board: Board,
  seat: Seat,
  teams?: Record<Seat, Team>,
  tuning?: Partial<AiTuning>,
): number => {
  const base = materialEval(board, seat, teams, tuning)
  const team = teams?.[seat] ?? teamOf(seat)
  const defenseWeight = tuning?.flagDefenseWeight ?? DEFAULT_AI_TUNING.flagDefenseWeight
  let ownEngineers = 0
  let enemyMines = 0
  let ownMines = 0
  let enemyEngineers = 0
  const ownFlagNodes: string[] = []

  Object.entries(board).forEach(([nodeId, piece]) => {
    if (!piece) return
    const own = (teams?.[piece.owner] ?? teamOf(piece.owner)) === team
    if (piece.type === 'flag' && own) ownFlagNodes.push(nodeId)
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
    bonus += ownEngineers * 3 * defenseWeight
    if (ownEngineers === 0) bonus -= enemyMines * 4 * defenseWeight
  }
  // 对方没有工兵时，己方剩余地雷更难被拆除
  if (ownMines > 0 && enemyEngineers === 0) bonus += ownMines * 2 * defenseWeight
  // 残局守旗棋子按类型加权：敌方无工兵时己方地雷护旗价值大幅提高
  for (const flagNode of ownFlagNodes) {
    for (const neighbor of roadNeighbors(flagNode)) {
      const guard = board[neighbor]
      if (!guard || (teams?.[guard.owner] ?? teamOf(guard.owner)) !== team) continue
      if (guard.type === 'flag') continue
      if (guard.type === 'mine') {
        bonus += (enemyEngineers === 0 ? 5 : 1.5) * defenseWeight
      } else {
        bonus += (0.5 + PIECE_VALUE[guard.type] * 0.01) * defenseWeight
      }
    }
  }
  return base + bonus
}
