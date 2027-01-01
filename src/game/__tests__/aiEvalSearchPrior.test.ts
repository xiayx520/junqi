import { describe, expect, it } from 'vitest'
import { boardDistance, flagGuardValue, materialEval, quickMoveScore } from '../aiEval'
import { tacticalBonus } from '../aiTactics'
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
  it('大子占行营不再按棋子价值加分且有停留机会成本', () => {
    const campNode = homeNodeId(0, 2, 1)
    const normalNode = homeNodeId(0, 2, 2)
    const tuning = resolveTuning({
      attackObjectiveWeight: 0,
      flagDefenseWeight: 0,
      positionWeight: 0,
    })
    const evalAt = (type: PieceType, nodeId: string) =>
      materialEval(stateWith([[nodeId, type, 0]]).board, 0, undefined, tuning)
    const gain = (type: PieceType) => evalAt(type, campNode) - evalAt(type, normalNode)
    const commanderGain = gain('commander')
    const platoonGain = gain('platoonCommander')
    // 大子占营收益为负且不再随棋子价值放大；普通棋子保留固定的小幅行营价值
    expect(commanderGain).toBeLessThan(0)
    expect(platoonGain).toBeGreaterThan(0)
    expect(gain('armyCommander')).toBeCloseTo(commanderGain, 5)
    expect(gain('divisionCommander')).toBeCloseTo(commanderGain, 5)
    expect(platoonGain - commanderGain).toBeGreaterThan(2.5)
  })

  it('快速评估不再无条件奖励进入行营', () => {
    const fromNode = homeNodeId(0, 3, 2)
    const campNode = homeNodeId(0, 2, 1)
    const normalNode = homeNodeId(0, 3, 3)
    const game = stateWith([[fromNode, 'commander', 0]])
    const fixedRng = () => 0
    expect(quickMoveScore(game.board, { from: fromNode, to: campNode }, fixedRng)).toBe(0)
    expect(quickMoveScore(game.board, { from: fromNode, to: normalNode }, fixedRng)).toBe(0)
  })

  it('大子连续滞留行营后给合法出营着法递增引导', () => {
    const campNode = homeNodeId(0, 2, 1)
    const entryFrom = homeNodeId(0, 3, 1)
    const game = stateWith([[campNode, 'divisionCommander', 0]])
    const piece = game.board[campNode]
    expect(piece).not.toBeNull()
    const move = getAllLegalMoves(game, 0).find(
      (candidate) =>
        candidate.from === campNode &&
        homeNodeId(0, 0, 0) !== candidate.to &&
        boardDistance(campNode, candidate.to) === 1,
    )
    expect(move).toBeDefined()
    const belief = buildBelief(game, 0, 'open')
    const record = (
      index: number,
      pieceId: string,
      from: string,
      to: string,
    ) => ({
      index,
      seat: 0 as Seat,
      from,
      to,
      pieceType: 'divisionCommander' as PieceType,
      pieceId,
      capturedType: null,
      capturedOwner: null,
      outcome: 'move' as const,
      commanderDown: false,
    })
    const entry = record(1, piece!.id, entryFrom, campNode)
    expect(tacticalBonus(game, 0, move!, belief, [entry])).toBe(0)
    // 入营后又经过 3 个己方回合仍未动身：出营引导开始生效
    const threeTurns = [
      entry,
      record(2, 'other-1', homeNodeId(0, 4, 0), homeNodeId(0, 4, 1)),
      record(3, 'other-2', homeNodeId(0, 4, 0), homeNodeId(0, 4, 1)),
      record(4, 'other-3', homeNodeId(0, 4, 0), homeNodeId(0, 4, 1)),
    ]
    const laterTurns = [
      ...threeTurns,
      record(5, 'other-4', homeNodeId(0, 4, 0), homeNodeId(0, 4, 1)),
      record(6, 'other-5', homeNodeId(0, 4, 0), homeNodeId(0, 4, 1)),
      record(7, 'other-6', homeNodeId(0, 4, 0), homeNodeId(0, 4, 1)),
    ]
    const earlyBonus = tacticalBonus(game, 0, move!, belief, threeTurns)
    const lateBonus = tacticalBonus(game, 0, move!, belief, laterTurns)
    expect(earlyBonus).toBeGreaterThan(0)
    expect(lateBonus).toBeGreaterThan(earlyBonus)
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

  it('非终局夺旗着法仍接受根节点威胁修正（2v2 单旗被夺不跳过）', () => {
    const flag1 = homeNodeId(1, 0, 1)
    const attacker = homeNodeId(1, 1, 1)
    const ownFlag = homeNodeId(0, 0, 1)
    const enemyAtFlag = homeNodeId(0, 1, 1)
    // 0 与 2 同队、1 与 3 同队；3 仍存活，因此夺 1 号旗不是终局
    const game = stateWith([
      [ownFlag, 'flag', 0],
      [attacker, 'commander', 0],
      [flag1, 'flag', 1],
      [enemyAtFlag, 'platoonCommander', 3],
    ])
    const move = { from: attacker, to: flag1 }
    const belief = buildBelief(game, 0, 'open')
    const before = rootPriorScores(game, 0, [move], belief, [game.board], resolveTuning())
    const after = [...before]
    refineRootThreats(game, 0, [move], after, [game.board], resolveTuning(), 10)
    // 非终局夺旗后己方军旗仍被敌子直接威胁，应照常扣减威胁损失
    expect(after[0]).toBeLessThan(before[0])
  })
})