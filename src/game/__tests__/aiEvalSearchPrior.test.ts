import { describe, expect, it } from 'vitest'
import { boardDistance, flagGuardValue, materialEval } from '../aiEval'
import { endgameEval } from '../aiEndgame'
import { buildBelief } from '../aiBelief'
import { refineRootThreats, rootPriorScores } from '../aiSearch'
import { resolveTuning } from '../aiTuning'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import type { GameState, Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

const positionOnlyTuning = {
  campValueWeight: 0,
  attackObjectiveWeight: 0,
  flagDefenseWeight: 0,
  positionWeight: 1,
}

describe('第四批：深化评估与搜索先验', () => {
  it('行营价值按棋子价值加权', () => {
    const campNode = homeNodeId(0, 2, 1)
    const normalNode = homeNodeId(0, 2, 2)
    const tuning = resolveTuning({
      attackObjectiveWeight: 0,
      flagDefenseWeight: 0,
      positionWeight: 0,
    })
    const evalAt = (type: PieceType, nodeId: string) =>
      materialEval(stateWith([[nodeId, type, 0]]).board, 0, undefined, tuning)
    const commanderGain = evalAt('commander', campNode) - evalAt('commander', normalNode)
    const platoonGain =
      evalAt('platoonCommander', campNode) - evalAt('platoonCommander', normalNode)
    expect(commanderGain - platoonGain).toBeCloseTo((90 - 9) * 0.045, 3)
  })

  it('守旗棋子按类型与敌方剩余工兵动态估值', () => {
    expect(flagGuardValue('mine', 0)).toBeGreaterThan(flagGuardValue('mine', 1))
    expect(flagGuardValue('mine', 0)).toBeGreaterThan(flagGuardValue('commander', 0))
    const flagNode = homeNodeId(0, 0, 1)
    const adjacentMine = homeNodeId(0, 0, 0)
    const farMine = homeNodeId(0, 0, 4)
    const enemyEngineer = homeNodeId(1, 5, 2)
    const tuning = resolveTuning({
      campValueWeight: 0,
      attackObjectiveWeight: 0,
      positionWeight: 0,
      flagDefenseWeight: 1,
    })
    const entries = (withEngineer: boolean, mineNode: string): Array<[string, PieceType, Seat]> => {
      const list: Array<[string, PieceType, Seat]> = [
        [flagNode, 'flag', 0],
        [mineNode, 'mine', 0],
      ]
      if (withEngineer) list.push([enemyEngineer, 'engineer', 1])
      return list
    }
    const gain = (withEngineer: boolean, evaluator: typeof materialEval) =>
      evaluator(
        stateWith(entries(withEngineer, adjacentMine)).board,
        0,
        undefined,
        tuning,
      ) -
      evaluator(stateWith(entries(withEngineer, farMine)).board, 0, undefined, tuning)
    expect(gain(false, materialEval)).toBeGreaterThan(gain(true, materialEval) + 4)
    // 残局中无敌方工兵时，地雷护旗还会获得额外价值
    expect(gain(false, endgameEval)).toBeGreaterThan(gain(false, materialEval) + 3)
  })

  it('被己方棋子堵死的棋子位置评估更低', () => {
    const blockedNode = homeNodeId(0, 3, 1)
    const openNode = homeNodeId(0, 3, 3)
    const blockers = [
      homeNodeId(0, 2, 1),
      homeNodeId(0, 4, 1),
      homeNodeId(0, 3, 0),
      homeNodeId(0, 3, 2),
    ]
    const entries = (commanderNode: string): Array<[string, PieceType, Seat]> => [
      [commanderNode, 'commander', 0],
      ...blockers.map((nodeId) => [nodeId, 'mine', 0] as [string, PieceType, Seat]),
    ]
    const blocked = materialEval(
      stateWith(entries(blockedNode)).board,
      0,
      undefined,
      positionOnlyTuning,
    )
    const open = materialEval(
      stateWith(entries(openNode)).board,
      0,
      undefined,
      positionOnlyTuning,
    )
    expect(open - blocked).toBeGreaterThan(1)
  })

  it('工兵更接近敌方剩余地雷时获得可达性小加成', () => {
    const enemyMine = homeNodeId(1, 1, 2)
    const nearNode = homeNodeId(0, 3, 3)
    const farNode = homeNodeId(0, 2, 2)
    const evalAt = (engineerNode: string) =>
      materialEval(
        stateWith([
          [engineerNode, 'engineer', 0],
          [enemyMine, 'mine', 1],
        ]).board,
        0,
        undefined,
        positionOnlyTuning,
      )
    expect(boardDistance(nearNode, enemyMine)).toBeLessThan(boardDistance(farNode, enemyMine))
    expect(evalAt(nearNode)).toBeGreaterThan(evalAt(farNode) + 0.3)
  })

  it('炸弹贴近己方大子时获得协同与保护加成', () => {
    const commanderNode = homeNodeId(0, 3, 1)
    const adjacentBomb = homeNodeId(0, 3, 0)
    const farBomb = homeNodeId(0, 3, 4)
    const evalWithBomb = (bombNode: string) =>
      materialEval(
        stateWith([
          [commanderNode, 'commander', 0],
          [bombNode, 'bomb', 0],
        ]).board,
        0,
        undefined,
        positionOnlyTuning,
      )
    expect(evalWithBomb(adjacentBomb)).toBeGreaterThan(evalWithBomb(farBomb) + 2)
  })

  it('根先验对直接夺旗着法给出明显高分', () => {
    const commanderNode = homeNodeId(0, 1, 1)
    const flagNode = homeNodeId(0, 0, 1)
    const game = stateWith([
      [commanderNode, 'commander', 0],
      [flagNode, 'flag', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const moves = getAllLegalMoves(game, 0)
    const priors = rootPriorScores(game, 0, moves, belief, [game.board], resolveTuning())
    const flagMove = moves.findIndex(
      (move) => move.from === commanderNode && move.to === flagNode,
    )
    expect(flagMove).toBeGreaterThanOrEqual(0)
    const bestOther = Math.max(...priors.filter((_, index) => index !== flagMove))
    expect(priors[flagMove]).toBeGreaterThan(bestOther)
  })

  it('根先验的威胁图修正会惩罚放任敌方贴近己方军旗的着法', () => {
    const ownFlag = homeNodeId(0, 0, 1)
    const ownCampCommander = homeNodeId(0, 2, 1)
    const enemyCommander = homeNodeId(0, 1, 1)
    const quietMover = homeNodeId(0, 4, 0)
    const game = stateWith([
      [ownFlag, 'flag', 0],
      [ownCampCommander, 'commander', 0],
      [quietMover, 'platoonCommander', 0],
      [enemyCommander, 'commander', 1],
    ])
    const moves = getAllLegalMoves(game, 0)
    const captureIndex = moves.findIndex(
      (move) => move.from === ownCampCommander && move.to === enemyCommander,
    )
    const quietIndex = moves.findIndex(
      (move) =>
        move.from === quietMover &&
        game.board[move.to] === null &&
        move.to !== enemyCommander,
    )
    expect(captureIndex).toBeGreaterThanOrEqual(0)
    expect(quietIndex).toBeGreaterThanOrEqual(0)
    const before = moves.map(() => 0)
    const after = moves.map(() => 0)
    refineRootThreats(game, 0, moves, after, [game.board], resolveTuning(), 12)
    const quietPenalty = before[quietIndex] - after[quietIndex]
    expect(quietPenalty).toBeGreaterThan(1000)
    expect(after[quietIndex]).toBeLessThan(after[captureIndex])
  })
})