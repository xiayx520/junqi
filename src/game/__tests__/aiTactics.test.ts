import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { buildBelief } from '../aiBelief'
import { quickMoveScore } from '../aiEval'
import { estimateTarget, tacticalBonus } from '../aiTactics'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { mulberry32 } from '../setup'
import type { GameState, Layout, MoveRecord, PieceType, Seat } from '../types'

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

const fixedRng = () => 0

describe('工兵排雷与炸弹换子战术', () => {
  it('工兵拆雷的快速评分高于打普通小子', () => {
    const mineGame = stateWith([
      [homeNodeId(0, 3, 0), 'engineer', 0],
      [homeNodeId(0, 2, 0), 'mine', 1],
    ])
    const mineMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    expect(quickMoveScore(mineGame.board, mineMove, fixedRng)).toBeGreaterThan(25)

    const smallGame = stateWith([
      [homeNodeId(0, 3, 0), 'engineer', 0],
      [homeNodeId(0, 2, 0), 'platoonCommander', 1],
    ])
    const smallMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    expect(quickMoveScore(mineGame.board, mineMove, fixedRng)).toBeGreaterThan(
      quickMoveScore(smallGame.board, smallMove, fixedRng),
    )
  })

  it('炸弹炸大棋的评分明显高于炸小子或地雷', () => {
    const commanderGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'commander', 1],
    ])
    const commanderMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    const commanderScore = quickMoveScore(commanderGame.board, commanderMove, fixedRng)

    const platoonGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'platoonCommander', 1],
    ])
    const platoonScore = quickMoveScore(platoonGame.board, commanderMove, fixedRng)

    const mineGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'mine', 1],
    ])
    const mineScore = quickMoveScore(mineGame.board, commanderMove, fixedRng)

    expect(commanderScore).toBeGreaterThan(50)
    expect(commanderScore).toBeGreaterThan(platoonScore)
    expect(commanderScore).toBeGreaterThan(mineScore)
    expect(mineScore).toBeLessThan(0)
  })

  it('工兵优先攻击可见地雷而不是普通棋子', () => {
    const game = stateWith([
      [homeNodeId(0, 3, 0), 'engineer', 0],
      [homeNodeId(0, 2, 0), 'mine', 1],
      [homeNodeId(1, 4, 3), 'platoonCommander', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const mineMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    const otherMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 4, 1) }
    expect(tacticalBonus(game, 0, mineMove, belief)).toBeGreaterThan(
      tacticalBonus(game, 0, otherMove, belief),
    )
  })

  it('炸弹优先攻击可见大棋，不主动炸小棋或地雷', () => {
    const commanderGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'commander', 1],
    ])
    const commanderMove = { from: homeNodeId(0, 3, 0), to: homeNodeId(0, 2, 0) }
    const commanderBelief = buildBelief(commanderGame, 0, 'open')
    const commanderBonus = tacticalBonus(commanderGame, 0, commanderMove, commanderBelief)

    const platoonGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'platoonCommander', 1],
    ])
    const platoonBonus = tacticalBonus(platoonGame, 0, commanderMove, buildBelief(platoonGame, 0, 'open'))

    const mineGame = stateWith([
      [homeNodeId(0, 3, 0), 'bomb', 0],
      [homeNodeId(0, 2, 0), 'mine', 1],
    ])
    const mineBonus = tacticalBonus(mineGame, 0, commanderMove, buildBelief(mineGame, 0, 'open'))

    expect(commanderBonus).toBeGreaterThan(platoonBonus)
    expect(commanderBonus).toBeGreaterThan(mineBonus)
    expect(mineBonus).toBeLessThan(0)
  })

  it('暗棋下工兵仍会估算后排暗子的地雷概率', () => {
    const game = stateWith(
      [
        [homeNodeId(1, 2, 3), 'engineer', 0],
        [homeNodeId(1, 2, 4), 'engineer', 0],
        [homeNodeId(1, 1, 3), 'mine', 1],
      ],
      true,
    )
    const belief = buildBelief(game, 0, 'dark')
    const move = { from: homeNodeId(1, 2, 3), to: homeNodeId(1, 1, 3) }
    const estimate = estimateTarget(game, move, belief)
    expect(estimate).not.toBeNull()
    expect(estimate?.known).toBe(false)
    expect(estimate?.mineProbability ?? 0).toBeGreaterThan(0)
    expect(tacticalBonus(game, 0, move, belief)).toBeGreaterThan(0)
  })

  it('只剩最后一名工兵且敌方仍有地雷时会更加谨慎', () => {
    const oneEngineer = stateWith([
      [homeNodeId(0, 2, 3), 'engineer', 0],
      [homeNodeId(0, 1, 3), 'mine', 1],
    ])
    const twoEngineers = stateWith([
      [homeNodeId(0, 2, 3), 'engineer', 0],
      [homeNodeId(0, 2, 4), 'engineer', 0],
      [homeNodeId(0, 1, 3), 'mine', 1],
    ])
    const move = { from: homeNodeId(0, 2, 3), to: homeNodeId(0, 1, 3) }
    expect(
      tacticalBonus(twoEngineers, 0, move, buildBelief(twoEngineers, 0, 'dark')),
    ).toBeGreaterThan(tacticalBonus(oneEngineer, 0, move, buildBelief(oneEngineer, 0, 'dark')))
  })

  it('AI 在多个选择中优先用炸弹炸司令', () => {
    const bombNode = homeNodeId(0, 3, 0)
    const commanderNode = homeNodeId(0, 2, 0)
    const game = stateWith([
      [bombNode, 'bomb', 0],
      [homeNodeId(0, 3, 2), 'platoonCommander', 0],
      [commanderNode, 'commander', 1],
    ])
    const move = chooseAiMove(game, 0, 'open', {
      difficulty: 'heuristic',
      rng: mulberry32(1),
    })
    expect(move).toEqual({ from: bombNode, to: commanderNode })
  })

  it('AI 在多个选择中优先用工兵排雷', () => {
    const engineerNode = homeNodeId(0, 3, 0)
    const mineNode = homeNodeId(0, 2, 0)
    const game = stateWith([
      [engineerNode, 'engineer', 0],
      [homeNodeId(0, 3, 2), 'platoonCommander', 0],
      [mineNode, 'mine', 1],
    ])
    const move = chooseAiMove(game, 0, 'open', {
      difficulty: 'heuristic',
      rng: mulberry32(1),
    })
    expect(move).toEqual({ from: engineerNode, to: mineNode })
  })

  it('炸弹炸军旗视为直接获胜', () => {
    const bombNode = homeNodeId(0, 3, 0)
    const flagNode = homeNodeId(0, 2, 0)
    const game = stateWith([
      [bombNode, 'bomb', 0],
      [homeNodeId(0, 3, 2), 'platoonCommander', 0],
      [flagNode, 'flag', 1],
    ])
    const move = { from: bombNode, to: flagNode }
    expect(quickMoveScore(game.board, move, fixedRng)).toBe(10_000)
    const belief = buildBelief(game, 0, 'open')
    expect(tacticalBonus(game, 0, move, belief)).toBeGreaterThan(50)
    expect(
      chooseAiMove(game, 0, 'open', { difficulty: 'heuristic', rng: mulberry32(1) }),
    ).toEqual(move)
  })

  it('四暗下炸弹会主动靠近战报推断为司令的隐藏大子', () => {
    const bombNode = homeNodeId(0, 4, 2)
    const targetNode = homeNodeId(0, 3, 1)
    const approachNode = homeNodeId(0, 4, 1)
    const unrelatedNode = homeNodeId(0, 5, 2)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [bombNode, 'bomb', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [targetNode, 'commander', 1],
    ])
    const hiddenCommander = game.board[targetNode]!
    const record: MoveRecord = {
      index: 1,
      seat: 1,
      from: homeNodeId(1, 4, 0),
      to: targetNode,
      pieceType: 'commander',
      pieceId: hiddenCommander.id,
      capturedType: 'armyCommander',
      capturedOwner: 0,
      outcome: 'attackerWins',
      commanderDown: false,
    }
    const belief = buildBelief(game, 0, 'dark', [], [record])
    expect(belief.seats.get(1)?.allowed.get(targetNode)).toEqual(['commander'])
    const approachBonus = tacticalBonus(
      game,
      0,
      { from: bombNode, to: approachNode },
      belief,
    )
    const unrelatedBonus = tacticalBonus(
      game,
      0,
      { from: bombNode, to: unrelatedNode },
      belief,
    )
    expect(approachBonus).toBeGreaterThan(0)
    expect(unrelatedBonus).toBe(0)
    expect(approachBonus).toBeGreaterThan(unrelatedBonus)
  })

  it('四暗普通暗子不会被炸弹当成高疑似大子，不读取真实棋种', () => {
    const bombNode = homeNodeId(0, 4, 2)
    const targetNode = homeNodeId(0, 3, 1)
    const approachNode = homeNodeId(0, 4, 1)
    const asCommander = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [bombNode, 'bomb', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [targetNode, 'commander', 1],
    ])
    const asPlatoon = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [bombNode, 'bomb', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [targetNode, 'platoonCommander', 1],
    ])
    const move = { from: bombNode, to: approachNode }
    const commanderBonus = tacticalBonus(
      asCommander,
      0,
      move,
      buildBelief(asCommander, 0, 'dark'),
    )
    const platoonBonus = tacticalBonus(
      asPlatoon,
      0,
      move,
      buildBelief(asPlatoon, 0, 'dark'),
    )
    expect(commanderBonus).toBe(0)
    expect(platoonBonus).toBe(0)
    expect(commanderBonus).toBeCloseTo(platoonBonus, 9)
  })

  it('只剩最后一颗炸弹时只靠近更高置信度的大子', () => {
    const bombNode = homeNodeId(0, 4, 2)
    const targetNode = homeNodeId(0, 3, 1)
    const approachNode = homeNodeId(0, 4, 1)
    const move = { from: bombNode, to: approachNode }
    const buildInference = (extraBomb: boolean, capturedType: PieceType) => {
      const entries: Array<[string, PieceType, Seat]> = [
        [homeNodeId(0, 0, 1), 'flag', 0],
        [bombNode, 'bomb', 0],
        [homeNodeId(1, 0, 1), 'flag', 1],
        [targetNode, 'commander', 1],
      ]
      if (extraBomb) entries.push([homeNodeId(0, 5, 0), 'bomb', 0])
      const game = stateWith(entries)
      const target = game.board[targetNode]!
      const record: MoveRecord = {
        index: 1,
        seat: 1,
        from: homeNodeId(1, 4, 0),
        to: targetNode,
        pieceType: 'commander',
        pieceId: target.id,
        capturedType,
        capturedOwner: 0,
        outcome: 'attackerWins',
        commanderDown: false,
      }
      return {
        game,
        belief: buildBelief(game, 0, 'dark', [], [record]),
      }
    }

    // 吃掉营长后，目标大子概率约 0.52：两颗炸弹可尝试靠近，只剩一颗时先保守
    const mediumTwo = buildInference(true, 'battalionCommander')
    const mediumOne = buildInference(false, 'battalionCommander')
    expect(
      tacticalBonus(mediumTwo.game, 0, move, mediumTwo.belief),
    ).toBeGreaterThan(0)
    expect(tacticalBonus(mediumOne.game, 0, move, mediumOne.belief)).toBe(0)

    // 吃掉军长后，目标已被收窄为司令，最后一颗炸弹仍会靠近
    const highConfidence = buildInference(false, 'armyCommander')
    expect(
      tacticalBonus(highConfidence.game, 0, move, highConfidence.belief),
    ).toBeGreaterThan(0)
  })
})
