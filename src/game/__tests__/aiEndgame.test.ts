import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { buildBelief } from '../aiBelief'
import { countMovablePieces, countPieces, endgameEval, isEndgame } from '../aiEndgame'
import { endgameKnowledgeBonus } from '../aiEndgameBook'
import { shouldUseEndgameSearch } from '../aiEndgameSearch'
import { materialEval } from '../aiEval'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>) => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

// 四家各保留 1 面军旗和 3 颗地雷（共 16 枚不可移动棋子），再补若干可移动棋子
const fourSeatStaticWithMovables = (movableCount: number): Array<[string, PieceType, Seat]> => {
  const entries: Array<[string, PieceType, Seat]> = []
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    entries.push([homeNodeId(seat, 0, 1), 'flag', seat])
    entries.push([homeNodeId(seat, 1, 0), 'mine', seat])
    entries.push([homeNodeId(seat, 1, 1), 'mine', seat])
    entries.push([homeNodeId(seat, 1, 2), 'mine', seat])
  }
  const movableTypes: PieceType[] = ['engineer', 'platoonCommander', 'companyCommander']
  for (let index = 0; index < movableCount; index += 1) {
    const seat = (index % 4) as Seat
    const row = 4 + Math.floor(index / 4)
    entries.push([homeNodeId(seat, row, index % 3), movableTypes[index % movableTypes.length], seat])
  }
  return entries
}

describe('残局评估', () => {
  it('完整开局不会被判定为残局', () => {
    const game = createGame(createRandomLayouts())
    expect(isEndgame(game)).toBe(false)
  })

  it('少量棋子进入残局模式', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(1, 5, 2), 'mine', 1],
    ])
    expect(isEndgame(game)).toBe(true)
  })

  it('敌方仍有地雷时提高己方工兵价值', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(0, 5, 3), 'platoonCommander', 0],
      [homeNodeId(1, 0, 1), 'mine', 1],
      [homeNodeId(1, 0, 3), 'mine', 1],
    ])
    expect(endgameEval(game.board, 0)).toBeGreaterThan(materialEval(game.board, 0))
  })

  it('没有工兵时剩余敌方地雷会降低评估', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'platoonCommander', 0],
      [homeNodeId(1, 0, 1), 'mine', 1],
      [homeNodeId(1, 0, 3), 'mine', 1],
    ])
    expect(endgameEval(game.board, 0)).toBeLessThan(materialEval(game.board, 0))
  })

  it('四家仍有军旗与地雷、总棋子 20~24 枚时按可移动棋子数进入残局知识', () => {
    for (const movableCount of [4, 8]) {
      const game = stateWith(fourSeatStaticWithMovables(movableCount))
      expect(countPieces(game.board)).toBe(16 + movableCount)
      expect(countMovablePieces(game.board)).toBe(movableCount)
      expect(isEndgame(game)).toBe(true)
      // 总棋子仍高于精确搜索阈值，两套触发保持独立
      expect(shouldUseEndgameSearch(game)).toBe(false)
    }

    const game24 = stateWith(fourSeatStaticWithMovables(8))
    expect(isEndgame(game24, { endgameKnowledgeMaxMovablePieces: 7 })).toBe(false)
    expect(isEndgame(game24, { endgameKnowledgeMaxMovablePieces: 8 })).toBe(true)

    // 总棋子低于精确搜索阈值而可移动棋子阈值设得更低时，精确搜索仍独立启用
    const game14 = stateWith(fourSeatStaticWithMovables(4))
    for (const seat of [0, 1] as Seat[]) {
      for (const column of [0, 1, 2]) {
        game14.board[homeNodeId(seat, 1, column)] = null
      }
    }
    expect(countPieces(game14.board)).toBe(14)
    expect(isEndgame(game14, { endgameKnowledgeMaxMovablePieces: 3 })).toBe(false)
    expect(shouldUseEndgameSearch(game14)).toBe(true)
  })

  it('残局知识在四家仍有地雷时生效，降低可移动棋子阈值后不再生效', () => {
    const engineerNode = homeNodeId(1, 2, 0)
    const targetMine = homeNodeId(1, 1, 0)
    const entries = fourSeatStaticWithMovables(6)
    const game = stateWith([
      ...entries,
      [engineerNode, 'engineer', 0],
    ])
    expect(countPieces(game.board)).toBe(23)
    expect(isEndgame(game)).toBe(true)
    const belief = buildBelief(game, 0, 'open')
    const move = { from: engineerNode, to: targetMine }
    const active = endgameKnowledgeBonus(game, 0, move, belief)
    expect(active).toBeGreaterThan(0)
    expect(
      endgameKnowledgeBonus(game, 0, move, belief, { endgameKnowledgeMaxMovablePieces: 0 }),
    ).toBe(0)
  })

  it('可移动棋子触发的残局知识覆盖启发式 / 浅层搜索 / MCTS', () => {
    const game = stateWith(fourSeatStaticWithMovables(8))
    const legal = getAllLegalMoves(game, 0)
    expect(legal.length).toBeGreaterThan(0)
    for (const difficulty of ['heuristic', 'search', 'mcts'] as const) {
      const move = chooseAiMove(game, 0, 'open', {
        difficulty,
        rng: mulberry32(17),
        timeBudgetMs: 40,
        tuning: {
          endgameKnowledgeMaxMovablePieces: 20,
          endgameSearchMaxPieces: 0,
          mctsMaxIterations: 40,
        },
      })
      expect(move).not.toBeNull()
      expect(legal).toContainEqual(move)
    }
  })
})
