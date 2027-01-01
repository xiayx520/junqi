import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { buildBelief } from '../aiBelief'
import { estimateTarget, isHighBombSuspicion, offenseObjectiveBonus, tacticalBonus } from '../aiTactics'
import { materialEval } from '../aiEval'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { mulberry32 } from '../setup'
import type { GameState, Layout, PieceType, Seat, VisibilityMode } from '../types'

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

const aiMove = (game: GameState, visibility: VisibilityMode = 'dark') =>
  chooseAiMove(game, 0, visibility, {
    difficulty: 'heuristic',
    rng: mulberry32(1),
    tuning: { endgameSearchMaxPieces: 0 },
  })

const aiMoveAtDifficulty = (
  game: GameState,
  difficulty: 'heuristic' | 'search' | 'mcts',
  visibility: VisibilityMode = 'dark',
) =>
  chooseAiMove(game, 0, visibility, {
    difficulty,
    rng: mulberry32(1),
    timeBudgetMs: difficulty === 'mcts' ? Number.POSITIVE_INFINITY : 800,
    tuning:
      difficulty === 'mcts'
        ? {
            endgameSearchMaxPieces: 0,
            mctsMaxIterations: 200,
            mctsWorlds: 4,
            mctsEndgameWorlds: 4,
            mctsDepth: 4,
            mctsEndgameDepth: 4,
          }
        : { endgameSearchMaxPieces: 0 },
  })

describe('进攻目标与工兵行为专项', () => {
  it('军旗邻位的不可移动地雷不再触发固定重罚', () => {
    const adjacent = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 0, 0), 'mine', 1],
    ])
    const far = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 0, 4), 'mine', 1],
    ])
    expect(materialEval(adjacent.board, 0)).toBeCloseTo(materialEval(far.board, 0), 5)
  })

  it('残局中敌方军旗被地雷守卫时，工兵优先排雷；军旗暴露后直接夺旗', () => {
    const engineerNode = homeNodeId(1, 2, 1)
    const mineNode = homeNodeId(1, 1, 1)
    const flagNode = homeNodeId(1, 0, 1)
    const guarded = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [engineerNode, 'engineer', 0],
      [flagNode, 'flag', 1],
      [mineNode, 'mine', 1],
    ])
    expect(aiMove(guarded, 'open')).toEqual({ from: engineerNode, to: mineNode })

    const exposed = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(1, 1, 1), 'engineer', 0],
      [flagNode, 'flag', 1],
    ])
    expect(aiMove(exposed, 'open')).toEqual({ from: homeNodeId(1, 1, 1), to: flagNode })
  })

  it('暗棋下工兵优先攻击高疑似地雷，同时允许主动引爆高疑似炸弹', () => {
    const engineerNode = homeNodeId(1, 2, 1)
    const mineLikeNode = homeNodeId(1, 1, 1)
    const bombLikeNode = homeNodeId(1, 2, 0)
    const hiddenFlagNode = homeNodeId(1, 0, 1)
    const game = stateWith(
      [
        [homeNodeId(0, 0, 1), 'flag', 0],
        [engineerNode, 'engineer', 0],
        [hiddenFlagNode, 'flag', 1],
        [mineLikeNode, 'mine', 1],
        [bombLikeNode, 'bomb', 1],
      ],
      true,
    )
    const belief = buildBelief(game, 0, 'dark')
    const mineMove = { from: engineerNode, to: mineLikeNode }
    const bombMove = { from: engineerNode, to: bombLikeNode }
    const mineEstimate = estimateTarget(game, mineMove, belief)
    const bombEstimate = estimateTarget(game, bombMove, belief)
    expect(mineEstimate?.mineProbability ?? 0).toBeGreaterThan(bombEstimate?.mineProbability ?? 1)
    expect(bombEstimate?.bombProbability ?? 0).toBeGreaterThan(mineEstimate?.bombProbability ?? 1)
    expect(
      isHighBombSuspicion(
        bombMove,
        belief,
        1,
        bombEstimate?.bombProbability ?? 0,
      ),
    ).toBe(true)
    expect(tacticalBonus(game, 0, mineMove, belief)).toBeGreaterThan(0)
    expect(tacticalBonus(game, 0, mineMove, belief)).toBeGreaterThan(
      tacticalBonus(game, 0, bombMove, belief),
    )
    expect(aiMove(game)).toEqual(mineMove)
  })

  it('工兵会主动引爆高疑似炸弹，邻接空行营时更积极', () => {
    const engineerNode = homeNodeId(1, 3, 0)
    const bombNode = homeNodeId(1, 2, 0)
    const flagNode = homeNodeId(1, 0, 3)
    // 用不可移动的己方棋子占住敌方军旗邻位，避免一步夺旗威胁盖过引爆决策
    const blockers: Array<[string, PieceType, Seat]> = [
      [homeNodeId(1, 1, 3), 'mine', 0],
      [homeNodeId(1, 0, 2), 'mine', 0],
      [homeNodeId(1, 0, 4), 'mine', 0],
    ]
    const emptyCampGame = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [engineerNode, 'engineer', 0],
      ...blockers,
      [flagNode, 'flag', 1],
      [bombNode, 'bomb', 1],
    ])
    const blockedCampGame = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [engineerNode, 'engineer', 0],
      [homeNodeId(1, 2, 1), 'platoonCommander', 0],
      ...blockers,
      [flagNode, 'flag', 1],
      [bombNode, 'bomb', 1],
    ])
    const move = { from: engineerNode, to: bombNode }
    const belief = buildBelief(emptyCampGame, 0, 'dark')
    const estimate = estimateTarget(emptyCampGame, move, belief)
    // R6A-02 把隐藏军旗期望收口为 1 后，该唯一非军旗暗格的炸弹后验约为 0.096
    expect(estimate?.bombProbability ?? 0).toBeGreaterThan(0.09)
    expect(
      isHighBombSuspicion(
        move,
        belief,
        1,
        estimate?.bombProbability ?? 0,
      ),
    ).toBe(true)
    const emptyCampBonus = tacticalBonus(emptyCampGame, 0, move, belief)
    const blockedCampBonus = tacticalBonus(
      blockedCampGame,
      0,
      move,
      buildBelief(blockedCampGame, 0, 'dark'),
    )
    expect(emptyCampBonus).toBeGreaterThan(0)
    expect(emptyCampBonus).toBeGreaterThan(blockedCampBonus + 5)
    expect(aiMove(emptyCampGame)).toEqual(move)
  })

  it('可见的已知炸弹在启发式、浅层搜索和 MCTS 下都由工兵主动引爆', () => {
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
    const move = { from: engineerNode, to: bombNode }
    const belief = buildBelief(game, 0, 'open')
    const estimate = estimateTarget(game, move, belief)
    expect(estimate?.known).toBe(true)
    expect(estimate?.bombProbability).toBe(1)
    expect(tacticalBonus(game, 0, move, belief)).toBeGreaterThan(0)
    for (const difficulty of ['heuristic', 'search', 'mcts'] as const) {
      expect(aiMoveAtDifficulty(game, difficulty, 'open')).toEqual(move)
    }
  })

  it('启发式、浅层搜索和 MCTS 在开放局面下都优先用工兵排雷', () => {
    const engineerNode = homeNodeId(0, 3, 0)
    const mineNode = homeNodeId(0, 2, 0)
    const game = stateWith([
      [engineerNode, 'engineer', 0],
      [homeNodeId(0, 3, 2), 'platoonCommander', 0],
      [mineNode, 'mine', 1],
    ])
    const move = { from: engineerNode, to: mineNode }
    for (const difficulty of ['heuristic', 'search', 'mcts'] as const) {
      expect(aiMoveAtDifficulty(game, difficulty, 'open')).toEqual(move)
    }
  })

  it('非工兵攻击疑似炸弹按交换价值判断：小棋可换，大子回避', () => {
    const smallGame = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(1, 2, 1), 'platoonCommander', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(1, 2, 0), 'bomb', 1],
    ])
    const bigGame = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(1, 2, 1), 'commander', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(1, 2, 0), 'bomb', 1],
    ])
    const move = { from: homeNodeId(1, 2, 1), to: homeNodeId(1, 2, 0) }
    const smallBonus = tacticalBonus(
      smallGame,
      0,
      move,
      buildBelief(smallGame, 0, 'dark'),
    )
    const bigBonus = tacticalBonus(bigGame, 0, move, buildBelief(bigGame, 0, 'dark'))
    expect(smallBonus).toBeGreaterThan(bigBonus)
    expect(smallBonus).toBeGreaterThan(0)
    expect(bigBonus).toBeLessThan(0)
  })

  it('中盘暗棋会向敌方军旗候选位置推进，而不是让工兵空转', () => {
    const commanderNode = homeNodeId(1, 2, 1)
    const approachNode = homeNodeId(1, 1, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 1, 1), 'engineer', 0],
      [commanderNode, 'commander', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(1, 1, 0), 'mine', 1],
      [homeNodeId(1, 3, 4), 'platoonCommander', 1],
    ], true)
    const belief = buildBelief(game, 0, 'dark')
    const approachMove = { from: commanderNode, to: approachNode }
    expect(offenseObjectiveBonus(game, 0, approachMove, belief)).toBeGreaterThan(0)
    expect(aiMove(game)).toEqual(approachMove)
  })

  it('新增暗棋判断不读取暗子真实棋种', () => {
    const entry = (
      type: PieceType,
    ): GameState =>
      stateWith([
        [homeNodeId(0, 0, 1), 'flag', 0],
        [homeNodeId(1, 2, 1), 'engineer', 0],
        [homeNodeId(1, 0, 1), 'flag', 1],
        [homeNodeId(1, 1, 1), type, 1],
      ])
    const asMine = entry('mine')
    const asBomb = entry('bomb')
    const beliefMine = buildBelief(asMine, 0, 'dark')
    const beliefBomb = buildBelief(asBomb, 0, 'dark')
    const move = { from: homeNodeId(1, 2, 1), to: homeNodeId(1, 1, 1) }
    expect(estimateTarget(asMine, move, beliefMine)).toEqual(
      estimateTarget(asBomb, move, beliefBomb),
    )
    expect(tacticalBonus(asMine, 0, move, beliefMine)).toBeCloseTo(
      tacticalBonus(asBomb, 0, move, beliefBomb),
      9,
    )
    expect(offenseObjectiveBonus(asMine, 0, move, beliefMine)).toBeCloseTo(
      offenseObjectiveBonus(asBomb, 0, move, beliefBomb),
      9,
    )
  })
})