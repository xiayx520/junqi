import { nodesById } from './board.ts'
import { findMovePath, getAllLegalMoves } from './moves.ts'
import { teamOf } from './pieces.ts'
import { resolveCombat } from './engine.ts'
import { buildBelief, sampleBoardFromBelief, type BeliefModel } from './aiBelief.ts'
import { chooseMcts } from './aiSearch.ts'
import { materialEval, PIECE_VALUE, quickMoveScore } from './aiEval.ts'
import { openingBonus } from './aiBook.ts'
import { tacticalBonus } from './aiTactics.ts'
import { ENDGAME, endgameEval, isEndgame } from './aiEndgame.ts'
import type {
  AiDifficulty,
  Board,
  GameState,
  Move,
  MoveRecord,
  Piece,
  Seat,
  VisibilityMode,
} from './types.ts'

// 单机模式：玩家固定执下方，其余三方由电脑控制
export const HUMAN_SEAT: Seat = 0
export const AI_MOVE_DELAY_MS = 1500

const SAMPLE_COUNT = 8
const SHALLOW_SAMPLE_COUNT = 5
const SHALLOW_TOP_MOVES = 8
const SHALLOW_REPLIES = 4

export interface AiMoveOptions {
  difficulty?: AiDifficulty
  rng?: () => number
  // 历史局面用于战报推断；默认只使用当前局面
  history?: GameState[]
  // 压缩后的战报记录，优先于 history；Web Worker 走这条路径
  records?: MoveRecord[]
  timeBudgetMs?: number
}

type Rng = () => number

const teamOfSeat = (game: GameState, seat: Seat) => game.teams?.[seat] ?? teamOf(seat)

const opponentsOf = (game: GameState, seat: Seat): Seat[] =>
  ([0, 1, 2, 3] as Seat[]).filter(
    (item) => !game.eliminated[item] && teamOfSeat(game, item) !== teamOfSeat(game, seat),
  )

const teammatesOf = (game: GameState, seat: Seat): Seat[] =>
  ([0, 1, 2, 3] as Seat[]).filter(
    (item) => item !== seat && !game.eliminated[item] && teamOfSeat(game, item) === teamOfSeat(game, seat),
  )

interface Simulation {
  board: Board
  flagCaptured: boolean
}

const simulateMove = (board: Board, move: Move): Simulation => {
  const next: Board = { ...board }
  const attacker = next[move.from]
  if (!attacker) return { board: next, flagCaptured: false }
  const defender = next[move.to]
  const result = resolveCombat(attacker, defender)

  switch (result.outcome) {
    case 'move':
      next[move.to] = attacker
      next[move.from] = null
      break
    case 'flagCaptured':
      next[move.to] = attacker
      next[move.from] = null
      return { board: next, flagCaptured: true }
    case 'attackerWins':
      next[move.to] = attacker
      next[move.from] = null
      break
    case 'defenderWins':
      next[move.from] = null
      break
    case 'bothDie':
      next[move.from] = null
      next[move.to] = null
      // 炸弹炸毁军旗同样视为夺旗胜利
      if (defender?.type === 'flag') return { board: next, flagCaptured: true }
      break
  }
  return { board: next, flagCaptured: false }
}

// 静态局面评估升级：子力 + 行营 + 司令存活 + 军旗守卫，残局使用专用评估
const evaluateBoard = (
  board: Board,
  seat: Seat,
  flagCaptured: boolean,
  endgame: boolean,
): number =>
  flagCaptured ? 1_000_000 : endgame ? endgameEval(board, seat) : materialEval(board, seat)

interface TeammateIntent {
  target: string
  attackerValue: number
  path: string[]
}

interface CoordinationInfo {
  intents: TeammateIntent[]
  // 正在威胁队友的敌子位置
  threats: Set<string>
}

// 队友意图共享：在信念抽样局面上推断队友的最佳吃子目标与路线，以及威胁队友的敌子
const buildCoordination = (
  game: GameState,
  seat: Seat,
  board: Board,
): CoordinationInfo => {
  const state: GameState = { ...game, board }
  const intents: TeammateIntent[] = []
  const threats = new Set<string>()

  for (const teammate of teammatesOf(game, seat)) {
    const moves = getAllLegalMoves(state, teammate)
    let best: { move: Move; value: number } | null = null
    for (const move of moves) {
      const defender = board[move.to]
      if (!defender || teamOfSeat(game, defender.owner) === teamOfSeat(game, seat)) continue
      const value = PIECE_VALUE[defender.type]
      if (!best || value > best.value) best = { move, value }
    }
    if (!best) continue
    const attacker = board[best.move.from] as Piece
    intents.push({
      target: best.move.to,
      attackerValue: PIECE_VALUE[attacker.type],
      path: findMovePath(state, best.move.from, best.move.to) ?? [],
    })
  }

  for (const enemy of opponentsOf(game, seat)) {
    for (const move of getAllLegalMoves(state, enemy)) {
      const defender = board[move.to]
      if (!defender || teamOfSeat(game, defender.owner) !== teamOfSeat(game, seat)) continue
      // 只关心正在威胁队友的敌子，自己受到的威胁交给常规评估
      if (defender.owner === seat) continue
      if (PIECE_VALUE[defender.type] >= 9) threats.add(move.from)
    }
  }

  return { intents, threats }
}

// 队友协同评分：抢队友目标、挡住队友路线扣分；吃掉威胁队友的敌子加分
const coordinationAdjust = (
  move: Move,
  board: Board,
  info: CoordinationInfo,
): number => {
  const attacker = board[move.from]
  if (!attacker) return 0
  const attackerValue = PIECE_VALUE[attacker.type]
  let score = 0
  for (const intent of info.intents) {
    if (move.to === intent.target) {
      // 队友也能吃掉同一目标时，用更便宜的棋子抢攻更划算
      score += attackerValue < intent.attackerValue ? 2 : -6
    } else if (intent.path.includes(move.to)) {
      score -= 8
    }
  }
  if (info.threats.has(move.to)) score += 5
  return score
}

const heuristicScores = (
  game: GameState,
  seat: Seat,
  moves: Move[],
  samples: Board[],
  rng: Rng,
  coordination: CoordinationInfo,
  belief: BeliefModel,
): number[] => {
  const endgame = isEndgame(game)
  // 预计算每个抽样局面中对手的合法着法，用于“走完是否会被吃”的威胁检查
  const enemyReplies = samples.map((sample) => {
    const state: GameState = { ...game, board: sample }
    const replies: Move[] = []
    for (const enemy of opponentsOf(game, seat)) {
      replies.push(...getAllLegalMoves(state, enemy))
    }
    return replies
  })

  return moves.map((move) => {
    let total = 0
    samples.forEach((sample, sampleIndex) => {
      const simulation = simulateMove(sample, move)
      total += evaluateBoard(simulation.board, seat, simulation.flagCaptured, endgame)
      // 我方走到的棋子若会被对手立即吃掉，扣除该棋子大部分价值
      const moved = simulation.board[move.to]
      if (
        moved &&
        teamOfSeat(game, moved.owner) === teamOfSeat(game, seat) &&
        PIECE_VALUE[moved.type] > 0
      ) {
        let bestThreatValue = 0
        enemyReplies[sampleIndex].forEach((reply) => {
          if (reply.to !== move.to) return
          const attacker = simulation.board[reply.from]
          if (!attacker || teamOfSeat(game, attacker.owner) === teamOfSeat(game, seat)) return
          const result = resolveCombat(attacker, moved)
          if (result.outcome === 'attackerWins' || result.outcome === 'bothDie') {
            bestThreatValue = Math.max(bestThreatValue, PIECE_VALUE[attacker.type])
          }
        })
        if (bestThreatValue > 0) {
          // 炸弹与来袭棋子同归于尽：对方是大棋时不应因为“会被吃”而过度扣分
          const penalty =
            moved.type === 'bomb'
              ? Math.max(0, PIECE_VALUE.bomb - bestThreatValue)
              : PIECE_VALUE[moved.type] * 0.7
          total -= penalty
        }
      }
    })
    let score = total / samples.length

    // 避免同一枚棋子在原地反复折返
    if (
      game.record?.seat === seat &&
      game.lastMove &&
      move.from === game.lastMove.to &&
      move.to === game.lastMove.from
    ) {
      score -= 15
    }
    if (nodesById[move.to]?.kind === 'camp') score += 3
    if (nodesById[move.to]?.kind === 'center') score += 0.6
    score += coordinationAdjust(move, samples[0] ?? game.board, coordination)
    // 规则型开局库只对非吃子着法提供小幅偏好，不覆盖战术评估
    score += openingBonus(game, seat, move)
    // 工兵排雷、炸弹换大棋的战术偏好
    score += tacticalBonus(game, seat, move, belief)
    // 近似着法之间保留少量随机性，避免每局完全相同的走法
    score += rng() * 0.8
    return score
  })
}

const chooseBest = (moves: Move[], scores: number[], rng: Rng): Move => {
  let best = -Infinity
  let bestMoves: Move[] = []
  moves.forEach((move, index) => {
    const score = scores[index]
    if (score > best) {
      best = score
      bestMoves = [move]
    } else if (Math.abs(score - best) < 1e-9) {
      bestMoves.push(move)
    }
  })
  return bestMoves[Math.floor(rng() * bestMoves.length)] ?? moves[0]
}

// 浅层搜索：对启发式排名靠前的着法，推演对手最有威胁的几步应手
const chooseShallow = (
  game: GameState,
  seat: Seat,
  moves: Move[],
  samples: Board[],
  rng: Rng,
  coordination: CoordinationInfo,
  belief: BeliefModel,
): Move => {
  const endgame = isEndgame(game)
  const base = heuristicScores(game, seat, moves, samples, rng, coordination, belief)
  const topLimit = endgame ? ENDGAME.shallowTopMoves : SHALLOW_TOP_MOVES
  const ranked = moves
    .map((move, index) => ({ move, index, score: base[index] }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topLimit)
  const enemies = opponentsOf(game, seat)
  const searchSamples = samples.slice(0, endgame ? 3 : 2)

  let bestMove = ranked[0]?.move ?? moves[0]
  let bestScore = -Infinity
  for (const candidate of ranked) {
    const { move } = candidate
    let worst = Infinity
    let flagWin = false
    for (const sample of searchSamples) {
      const after = simulateMove(sample, move)
      if (after.flagCaptured) {
        flagWin = true
        break
      }
      let value = evaluateBoard(after.board, seat, false, endgame)
      const replyState: GameState = { ...game, board: after.board }
      for (const enemy of enemies) {
        // 按快速评估挑出对手威胁最大的应手，再逐一计算最坏局面
        const replies = getAllLegalMoves(replyState, enemy)
          .map((reply) => ({ reply, threat: quickMoveScore(after.board, reply, rng) }))
          .sort((a, b) => b.threat - a.threat)
          .slice(0, endgame ? ENDGAME.shallowReplies : SHALLOW_REPLIES)
        for (const { reply } of replies) {
          const simulation = simulateMove(after.board, reply)
          value = Math.min(
            value,
            simulation.flagCaptured
              ? -1_000_000
              : evaluateBoard(simulation.board, seat, false, endgame),
          )
        }
      }
      worst = Math.min(worst, value)
    }
    const score = flagWin
      ? 1_000_000
      : candidate.score * 0.3 + (worst === Infinity ? 0 : worst) * 0.7
    if (score > bestScore) {
      bestScore = score
      bestMove = move
    }
  }
  return bestMove
}

/**
 * 为指定座位选择一步棋。
 *
 * 暗棋不会被直接读取：先根据可见局面与历史战报构建信念（记牌、军旗 / 地雷 / 炸弹约束），
 * 再从信念中抽样多个可能局面，按难度分别使用随机、启发式、浅层搜索或 MCTS 决策。
 */
export const chooseAiMove = (
  game: GameState,
  seat: Seat,
  visibility: VisibilityMode,
  rngOrOptions: Rng | AiMoveOptions = Math.random,
): Move | null => {
  if (game.winner !== null) return null
  const moves = getAllLegalMoves(game, seat)
  if (moves.length === 0) return null

  const options: AiMoveOptions =
    typeof rngOrOptions === 'function' ? { rng: rngOrOptions } : rngOrOptions
  const rng = options.rng ?? Math.random
  const difficulty: AiDifficulty = options.difficulty ?? 'heuristic'

  if (difficulty === 'random') {
    return moves[Math.floor(rng() * moves.length)] ?? moves[0]
  }

  const belief: BeliefModel = buildBelief(
    game,
    seat,
    visibility,
    options.history ?? [],
    options.records,
  )
  if (difficulty === 'mcts') {
    return chooseMcts(game, seat, belief, rng, options.timeBudgetMs ?? 800)
  }

  const endgame = isEndgame(game)
  const sampleCount =
    difficulty === 'search'
      ? endgame
        ? ENDGAME.shallowSamples
        : SHALLOW_SAMPLE_COUNT
      : endgame
        ? ENDGAME.heuristicSamples
        : SAMPLE_COUNT
  const samples: Board[] = []
  for (let i = 0; i < sampleCount; i += 1) {
    samples.push(sampleBoardFromBelief(game, belief, rng))
  }
  const coordination = buildCoordination(game, seat, samples[0] ?? game.board)

  if (difficulty === 'search') {
    return chooseShallow(game, seat, moves, samples, rng, coordination, belief)
  }
  return chooseBest(
    moves,
    heuristicScores(game, seat, moves, samples, rng, coordination, belief),
    rng,
  )
}
