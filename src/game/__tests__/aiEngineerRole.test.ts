import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { buildBelief } from '../aiBelief'
import { endgameKnowledgeBonus } from '../aiEndgameBook'
import { rootPriorScores } from '../aiSearch'
import { playSelfPlayGame } from '../aiSelfPlay'
import { resolveTuning } from '../aiTuning'
import { boardDistance, distanceToFlag } from '../aiEval'
import {
  assignEngineerTargets,
  engineerTargetApproachBonus,
  enemyMinesRemaining,
  estimateTarget,
  flagConversionBonus,
  offenseObjectiveBonus,
  shouldAttackHighBomb,
} from '../aiTactics'
import { homeNodeId, nodesById, railNodeIds } from '../board'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { mulberry32 } from '../setup'
import type {
  GameState,
  Layout,
  Move,
  MoveRecord,
  PieceType,
  Seat,
  VisibilityMode,
} from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>, fillEnemyRow5 = false): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  if (fillEnemyRow5) {
    for (let col = 0; col < 5; col += 1) {
      const nodeId = homeNodeId(1, 5, col)
      if (layouts[0][nodeId] || layouts[1][nodeId]) continue
      layouts[1][nodeId] = 'platoonCommander'
    }
  }
  return createGame(layouts)
}

const darkAiBelief = (game: GameState) =>
  buildBelief(game, 0, 'dark', [], [], {
    layoutPrior: 'ai',
    layoutPriorSeats: [1, 2, 3],
  })

const engineerMoves = (game: GameState, from: string): Move[] =>
  getAllLegalMoves(game, 0).filter((move) => move.from === from && !game.board[move.to])

const aiMoveAtDifficulty = (
  game: GameState,
  difficulty: 'heuristic' | 'search' | 'mcts',
  visibility: VisibilityMode = 'dark',
) =>
  chooseAiMove(game, 0, visibility, {
    difficulty,
    rng: mulberry32(1),
    timeBudgetMs: difficulty === 'mcts' ? Number.POSITIVE_INFINITY : 800,
    layoutPrior: 'ai',
    layoutPriorSeats: [1, 2, 3],
    tuning:
      difficulty === 'mcts'
        ? {
            endgameSearchMaxPieces: 0,
            mctsMaxIterations: 160,
            mctsWorlds: 4,
            mctsEndgameWorlds: 4,
            mctsDepth: 4,
            mctsEndgameDepth: 4,
          }
        : { endgameSearchMaxPieces: 0 },
  })

describe('工兵职责化与高疑似炸弹处理', () => {
  it('移除了工兵上铁路的无条件加分', () => {
    const engineerNode = homeNodeId(0, 3, 0)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [engineerNode, 'engineer', 0],
    ])
    const belief = buildBelief(game, 0, 'dark')
    const moves = getAllLegalMoves(game, 0)
    const railMove = moves.find((move) => move.from === engineerNode && move.to === homeNodeId(0, 2, 0))
    const roadMove = moves.find((move) => move.from === engineerNode && move.to === homeNodeId(0, 3, 1))
    expect(railMove).toBeDefined()
    expect(roadMove).toBeDefined()
    expect(railNodeIds.has(railMove!.to)).toBe(true)
    expect(railNodeIds.has(roadMove!.to)).toBe(false)
    const tuning = resolveTuning({
      openingWeight: 0,
      tacticalWeight: 0,
      attackObjectiveWeight: 0,
      styleWeight: 0,
      rootEvalPriorWeight: 0,
      rootThreatWeight: 0,
      endgameKnowledgeMaxMovablePieces: 0,
    })
    const priors = rootPriorScores(game, 0, moves, belief, [game.board], tuning)
    const railIndex = moves.findIndex((move) => move.from === railMove!.from && move.to === railMove!.to)
    const roadIndex = moves.findIndex((move) => move.from === roadMove!.from && move.to === roadMove!.to)
    expect(priors[railIndex]).toBeCloseTo(priors[roadIndex], 9)
  })

  it('工兵按信念锁定暗棋地雷目标，并向分到的目标推进', () => {
    const engineerNode = homeNodeId(0, 3, 0)
    const mineNode = homeNodeId(1, 1, 1)
    const game = stateWith(
      [
        [homeNodeId(0, 0, 1), 'flag', 0],
        [engineerNode, 'engineer', 0],
        [homeNodeId(1, 0, 1), 'flag', 1],
        [mineNode, 'mine', 1],
      ],
      true,
    )
    const belief = darkAiBelief(game)
    const engineer = game.board[engineerNode]!
    expect(enemyMinesRemaining(game, 0, belief)).toBeGreaterThan(0)
    const assignment = assignEngineerTargets(game, 0, belief)
    expect(assignment.get(engineer.id)?.nodeId).toBe(mineNode)
    expect(assignment.get(engineer.id)?.kind).toBe('mine')
    const moves = engineerMoves(game, engineerNode)
    const closer = moves.find(
      (move) => boardDistance(move.to, mineNode) < boardDistance(engineerNode, mineNode),
    )
    const farther = moves.find(
      (move) => boardDistance(move.to, mineNode) >= boardDistance(engineerNode, mineNode),
    )
    expect(closer).toBeDefined()
    expect(engineerTargetApproachBonus(game, 0, closer!, belief)).toBeGreaterThan(0)
    if (farther) expect(engineerTargetApproachBonus(game, 0, farther, belief)).toBe(0)
  })

  it('工兵离开行营但未朝目标推进时不再获得无条件出营奖励', () => {
    const campNode = homeNodeId(0, 2, 1)
    const mineNode = homeNodeId(1, 1, 1)
    const exitAway = homeNodeId(0, 1, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [campNode, 'engineer', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [mineNode, 'mine', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const engineer = game.board[campNode]!
    expect(assignEngineerTargets(game, 0, belief).get(engineer.id)?.nodeId).toBe(mineNode)
    expect(nodesById[campNode]?.kind).toBe('camp')
    expect(nodesById[exitAway]?.kind).not.toBe('camp')
    const move: Move = { from: campNode, to: exitAway }
    expect(boardDistance(exitAway, mineNode)).toBeGreaterThanOrEqual(
      boardDistance(campNode, mineNode),
    )
    expect(engineerTargetApproachBonus(game, 0, move, belief)).toBe(0)
  })

  it('MCTS 根节点不会把刚出营又折返的工兵着法当作职责着法强行优先', () => {
    const campNode = homeNodeId(0, 2, 1)
    const previousNode = homeNodeId(0, 1, 1)
    const blockerNodes = [
      homeNodeId(0, 2, 0),
      homeNodeId(0, 3, 1),
      homeNodeId(0, 2, 2),
      homeNodeId(0, 1, 0),
      homeNodeId(0, 1, 2),
      homeNodeId(0, 3, 0),
      homeNodeId(0, 3, 2),
    ]
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [campNode, 'engineer', 0],
      ...blockerNodes.map(
        (nodeId) => [nodeId, 'platoonCommander', 0] as [string, PieceType, Seat],
      ),
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(1, 1, 1), 'mine', 1],
      // 对手保留一枚可动棋子，避免任意着法都因对手无棋可走而立即终局
      [homeNodeId(1, 5, 0), 'engineer', 1],
    ])
    const engineer = game.board[campNode]!
    const entryRecord: MoveRecord = {
      index: 1,
      seat: 0,
      from: previousNode,
      to: campNode,
      pieceType: 'engineer',
      pieceId: engineer.id,
      capturedType: null,
      capturedOwner: null,
      outcome: 'move',
      commanderDown: false,
    }
    const moves = getAllLegalMoves(game, 0)
    const reverse: Move = { from: campNode, to: previousNode }
    expect(moves.some((move) => move.from === reverse.from && move.to === reverse.to)).toBe(true)
    const move = chooseAiMove(game, 0, 'open', {
      difficulty: 'mcts',
      rng: mulberry32(1),
      records: [entryRecord],
      timeBudgetMs: Number.POSITIVE_INFINITY,
      tuning: {
        endgameSearchMaxPieces: 0,
        mctsMaxIterations: 100,
        mctsWorlds: 4,
        mctsEndgameWorlds: 4,
        mctsDepth: 4,
        mctsEndgameDepth: 4,
      },
    })
    expect(move).not.toBeNull()
    expect(move?.from === reverse.from && move?.to === reverse.to).toBe(false)
  })

  it('多名工兵会分配到不同的排雷目标', () => {
    const engineerA = homeNodeId(0, 3, 0)
    const engineerB = homeNodeId(0, 3, 4)
    const mineA = homeNodeId(1, 1, 1)
    const mineB = homeNodeId(1, 1, 3)
    const game = stateWith(
      [
        [homeNodeId(0, 0, 1), 'flag', 0],
        [engineerA, 'engineer', 0],
        [engineerB, 'engineer', 0],
        [homeNodeId(1, 0, 1), 'flag', 1],
        [mineA, 'mine', 1],
        [mineB, 'mine', 1],
      ],
      true,
    )
    const belief = darkAiBelief(game)
    const assignment = assignEngineerTargets(game, 0, belief)
    expect(assignment.size).toBe(2)
    const targetNodes = [...assignment.values()].map((target) => target.nodeId)
    expect(new Set(targetNodes).size).toBe(2)
    expect(targetNodes).toEqual(expect.arrayContaining([mineA, mineB]))
    expect(nodeIsMineTarget(game, mineA)).toBe(true)
    expect(nodeIsMineTarget(game, mineB)).toBe(true)
  })

  it('敌方地雷未清时限制工兵纯距离夺旗，地雷清空后恢复推进评分', () => {
    const engineerNode = homeNodeId(1, 2, 1)
    const guardNode = homeNodeId(1, 1, 1)
    const flagNode = homeNodeId(1, 0, 1)
    const entry = (withMine: boolean): GameState =>
      stateWith([
        [homeNodeId(0, 0, 1), 'flag', 0],
        [engineerNode, 'engineer', 0],
        [flagNode, 'flag', 1],
        ...(withMine ? [[homeNodeId(1, 1, 0), 'mine', 1] as [string, PieceType, Seat]] : []),
      ])
    const withMine = entry(true)
    const noMine = entry(false)
    const move: Move = { from: engineerNode, to: guardNode }
    const mineBelief = buildBelief(withMine, 0, 'open')
    const noMineBelief = buildBelief(noMine, 0, 'open')
    expect(distanceToFlag(flagNode, move.to)).toBeLessThan(distanceToFlag(flagNode, move.from))
    expect(enemyMinesRemaining(withMine, 0, mineBelief)).toBeGreaterThan(0)
    expect(enemyMinesRemaining(noMine, 0, noMineBelief)).toBe(0)
    expect(offenseObjectiveBonus(noMine, 0, move, noMineBelief)).toBeGreaterThan(0)
    expect(flagConversionBonus(noMine, 0, move, noMineBelief)).toBeGreaterThan(0)
    expect(offenseObjectiveBonus(withMine, 0, move, mineBelief)).toBe(0)
    expect(flagConversionBonus(withMine, 0, move, mineBelief)).toBe(0)
  })

  it('高疑似炸弹会被分配为工兵目标，启发式与 MCTS 根先验都优先引爆', () => {
    const engineerNode = homeNodeId(1, 3, 0)
    const bombNode = homeNodeId(1, 2, 0)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [engineerNode, 'engineer', 0],
      [homeNodeId(1, 1, 3), 'mine', 0],
      [homeNodeId(1, 0, 2), 'mine', 0],
      [homeNodeId(1, 0, 4), 'mine', 0],
      [homeNodeId(1, 0, 3), 'flag', 1],
      [bombNode, 'bomb', 1],
    ])
    const belief = darkAiBelief(game)
    const engineer = game.board[engineerNode]!
    const assignment = assignEngineerTargets(game, 0, belief)
    expect(assignment.get(engineer.id)?.kind).toBe('bomb')
    const move = { from: engineerNode, to: bombNode }
    expect(aiMoveAtDifficulty(game, 'heuristic')).toEqual(move)
    const moves = getAllLegalMoves(game, 0)
    const priors = rootPriorScores(
      game,
      0,
      moves,
      belief,
      [game.board],
      resolveTuning({ endgameSearchMaxPieces: 0 }),
    )
    const attackIndex = moves.findIndex(
      (item) => item.from === move.from && item.to === move.to,
    )
    const unrelatedIndex = moves.findIndex(
      (item) => item.from === engineerNode && !game.board[item.to] && item.to !== move.to,
    )
    expect(priors[attackIndex]).toBeGreaterThan(priors[unrelatedIndex])
  })

  it('典型炸弹位没有行营躲避风险且置信度不足时，不盲目用工兵引爆', () => {
    const engineerNode = homeNodeId(1, 2, 1)
    const bombNode = homeNodeId(1, 2, 0)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [engineerNode, 'engineer', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(1, 1, 1), 'mine', 1],
      [bombNode, 'bomb', 1],
    ])
    const belief = darkAiBelief(game)
    const move: Move = { from: engineerNode, to: bombNode }
    const estimate = estimateTarget(game, move, belief)
    expect(estimate?.bombProbability ?? 1).toBeLessThan(0.6)
    expect(shouldAttackHighBomb(game, move, belief, 1, estimate?.bombProbability ?? 0)).toBe(false)
  })

  it('残局工兵机动只在朝分配目标推进时生效', () => {
    const engineerNode = homeNodeId(0, 3, 0)
    const mineNode = homeNodeId(1, 1, 2)
    const game = stateWith(
      [
        [homeNodeId(0, 0, 1), 'flag', 0],
        [engineerNode, 'engineer', 0],
        [homeNodeId(1, 0, 1), 'flag', 1],
        [mineNode, 'mine', 1],
      ],
      true,
    )
    const belief = darkAiBelief(game)
    const moves = engineerMoves(game, engineerNode)
    const towardRail = moves.find(
      (move) =>
        (railNodeIds.has(move.to) || nodesById[move.to]?.kind === 'camp') &&
        engineerTargetApproachBonus(game, 0, move, belief) > 0,
    )
    const awayRail = moves.find(
      (move) =>
        (railNodeIds.has(move.to) || nodesById[move.to]?.kind === 'camp') &&
        engineerTargetApproachBonus(game, 0, move, belief) <= 0,
    )
    expect(towardRail).toBeDefined()
    expect(awayRail).toBeDefined()
    expect(endgameKnowledgeBonus(game, 0, towardRail!, belief)).toBeGreaterThan(
      endgameKnowledgeBonus(game, 0, awayRail!, belief),
    )
  })

  it('暗棋目标分配与推进评分不读取暗子真实棋种', () => {
    const engineerNode = homeNodeId(0, 3, 0)
    const targetNode = homeNodeId(1, 1, 1)
    const entry = (type: PieceType): GameState =>
      stateWith(
        [
          [homeNodeId(0, 0, 1), 'flag', 0],
          [engineerNode, 'engineer', 0],
          [homeNodeId(1, 0, 1), 'flag', 1],
          [targetNode, type, 1],
        ],
        true,
      )
    const asMine = entry('mine')
    const asBomb = entry('bomb')
    const beliefMine = darkAiBelief(asMine)
    const beliefBomb = darkAiBelief(asBomb)
    const engineer = asMine.board[engineerNode]!
    expect(assignEngineerTargets(asMine, 0, beliefMine).get(engineer.id)).toEqual(
      assignEngineerTargets(asBomb, 0, beliefBomb).get(engineer.id),
    )
    const move = engineerMoves(asMine, engineerNode).find(
      (item) => boardDistance(item.to, targetNode) < boardDistance(engineerNode, targetNode),
    )!
    expect(engineerTargetApproachBonus(asMine, 0, move, beliefMine)).toBeCloseTo(
      engineerTargetApproachBonus(asBomb, 0, move, beliefBomb),
      9,
    )
  })

  it('自对弈报告记录工兵空走、朝目标推进与攻击统计', () => {
    const result = playSelfPlayGame({
      seed: 11,
      difficulty: 'heuristic',
      visibility: 'dark',
      maxMoves: 30,
      timeBudgetMs: 80,
      layoutPrior: 'ai',
      layoutPriorSeats: [1, 2, 3],
    })
    for (const metrics of result.teamMetrics) {
      expect(metrics.engineerEmptyMoves + metrics.engineerAttacks).toBe(metrics.engineerMoves)
      expect(metrics.engineerGoalMoves + metrics.engineerIdleMoves).toBe(metrics.engineerEmptyMoves)
      expect(metrics.engineerGoalMoves).toBeGreaterThanOrEqual(0)
      expect(metrics.engineerIdleMoves).toBeGreaterThanOrEqual(0)
    }
  })
})

const nodeIsMineTarget = (game: GameState, nodeId: string): boolean => {
  const belief = darkAiBelief(game)
  return [...assignEngineerTargets(game, 0, belief).values()].some(
    (target) => target.nodeId === nodeId && target.kind === 'mine',
  )
}