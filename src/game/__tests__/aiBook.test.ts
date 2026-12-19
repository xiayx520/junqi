import { describe, expect, it } from 'vitest'
import {
  OPENING_PLIES,
  OPENING_RULES,
  buildOpeningContext,
  openingBonus,
} from '../aiBook'
import { isEndgame } from '../aiEndgame'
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

describe('规则型开局库', () => {
  it('开局阶段给出有限偏好，步数超过开局后不再生效', () => {
    const game = createGame(createRandomLayouts(mulberry32(7)))
    const seat = game.turn
    const moves = getAllLegalMoves(game, seat)
    const bonuses = moves.map((move) => openingBonus(game, seat, move))
    expect(bonuses.every((value) => value >= -3 && value <= 4)).toBe(true)
    expect(bonuses.some((value) => value !== 0)).toBe(true)

    game.moveCount = OPENING_PLIES
    for (const move of moves) expect(openingBonus(game, seat, move)).toBe(0)
  })

  it('吃子着法不参与开局加分', () => {
    const game = createGame(createRandomLayouts(mulberry32(11)))
    const move = getAllLegalMoves(game, game.turn)[0]
    game.board[move.to] = { id: 'test-enemy', type: 'engineer', owner: 1 }
    expect(openingBonus(game, game.turn, move)).toBe(0)
  })

  it('残局阶段不参与开局加分', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(1, 5, 2), 'mine', 1],
    ])
    expect(isEndgame(game)).toBe(true)
    const move = getAllLegalMoves(game, 0)[0]
    expect(openingBonus(game, 0, move)).toBe(0)
  })

  it('开局规则表包含唯一规则并覆盖大子节奏 / 炸弹协防 / 工兵机动', () => {
    const ids = OPENING_RULES.map((rule) => rule.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual(
      expect.arrayContaining([
        'bigPieceRhythm',
        'bombSupport',
        'engineerRailChain',
        'smallPieceScreen',
        'crossingTempo',
      ]),
    )
    expect(OPENING_RULES.every((rule) => rule.description.length > 0)).toBe(true)
    expect(
      OPENING_RULES.every(
        (rule) => rule.phase === 'opening' && rule.weight > 0 && rule.category.length > 0,
      ),
    ).toBe(true)
  })

  it('炸弹移动到己方大子身后获得协防加分', () => {
    const layouts = emptyLayouts()
    const commanderNode = homeNodeId(0, 3, 2)
    const bombTarget = homeNodeId(0, 2, 2)
    const bombStart = homeNodeId(0, 4, 2)
    layouts[0][commanderNode] = 'commander'
    layouts[0][bombStart] = 'bomb'
    layouts[0][homeNodeId(0, 0, 0)] = 'flag'
    const game = createGame(layouts)
    const move = { from: bombStart, to: bombTarget }
    const context = buildOpeningContext(game, 0, move)
    expect(context).not.toBeNull()
    const bombSupport = OPENING_RULES.find((rule) => rule.id === 'bombSupport')
    expect(context && bombSupport ? bombSupport.bonus(context) : 0).toBeGreaterThan(0)
  })
})
