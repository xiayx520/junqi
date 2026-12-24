import { describe, expect, it } from 'vitest'
import { analyzeOpponentStyles, styleAdjustment, type OpponentStyle } from '../aiStyle'
import { centerNodeId, homeNodeId } from '../board'
import { createGame } from '../engine'
import type { GameState, Layout, MoveRecord, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) {
    layouts[seat][nodeId] = type
  }
  return createGame(layouts)
}

const moveRecord = (
  index: number,
  seat: Seat,
  from: string,
  to: string,
  outcome: MoveRecord['outcome'] = 'move',
  capturedOwner: Seat | null = null,
): MoveRecord => ({
  index,
  seat,
  from,
  to,
  pieceType: 'platoonCommander',
  pieceId: `p-${seat}-${index}`,
  capturedType: capturedOwner === null ? null : 'companyCommander',
  capturedOwner,
  outcome,
  commanderDown: false,
})

const baseStyle = (overrides: Partial<OpponentStyle> = {}): OpponentStyle => ({
  aggression: 0,
  defense: 0,
  capturePressure: 0,
  railActivity: 0,
  bombTendency: 0,
  moves: 10,
  battles: 0,
  ...overrides,
})

describe('对手风格建模', () => {
  it('从公开战报区分进攻型与防守型对手', () => {
    const game = stateWith([['h0-5-2', 'platoonCommander', 0]])
    // 座位 1 持续压向我方半场并主动交战
    const aggressive: MoveRecord[] = [
      moveRecord(1, 1, homeNodeId(1, 5, 2), homeNodeId(0, 5, 2)),
      moveRecord(2, 1, homeNodeId(1, 4, 0), homeNodeId(1, 5, 0)),
      moveRecord(3, 1, homeNodeId(1, 5, 0), homeNodeId(0, 5, 0)),
      moveRecord(4, 1, homeNodeId(1, 3, 0), homeNodeId(1, 4, 0)),
      moveRecord(5, 1, homeNodeId(1, 4, 2), homeNodeId(0, 5, 2), 'attackerWins', 0),
    ]
    // 座位 1 只在自己半场来回调动
    const defensive: MoveRecord[] = [
      moveRecord(1, 1, homeNodeId(1, 5, 0), homeNodeId(1, 4, 0)),
      moveRecord(2, 1, homeNodeId(1, 4, 0), homeNodeId(1, 3, 0)),
      moveRecord(3, 1, homeNodeId(1, 3, 0), homeNodeId(1, 2, 0)),
      moveRecord(4, 1, homeNodeId(1, 2, 0), homeNodeId(1, 1, 0)),
      moveRecord(5, 1, homeNodeId(1, 1, 0), homeNodeId(1, 2, 0)),
    ]

    const attackModel = analyzeOpponentStyles(game, 0, aggressive)
    const defenseModel = analyzeOpponentStyles(game, 0, defensive)
    const attackStyle = attackModel.seats.get(1) as OpponentStyle
    const defenseStyle = defenseModel.seats.get(1) as OpponentStyle

    expect(attackStyle.aggression).toBeGreaterThan(defenseStyle.aggression)
    expect(attackStyle.capturePressure).toBeGreaterThan(0)
    expect(defenseStyle.defense).toBeGreaterThan(attackStyle.defense)
    expect(attackStyle.moves).toBe(5)
    expect(attackStyle.battles).toBe(1)
  })

  it('同归于尽频率会体现在炸弹倾向上，且不读取暗子真实棋种', () => {
    const records: MoveRecord[] = [
      moveRecord(1, 1, homeNodeId(1, 4, 0), homeNodeId(1, 5, 0), 'bothDie'),
      moveRecord(2, 1, homeNodeId(1, 4, 1), homeNodeId(1, 5, 1), 'bothDie'),
      moveRecord(3, 1, homeNodeId(1, 4, 2), homeNodeId(1, 5, 2)),
      moveRecord(4, 1, homeNodeId(1, 4, 3), homeNodeId(1, 5, 3)),
    ]
    const gameA = stateWith([
      ['h1-5-0', 'bomb', 1],
      ['h1-5-1', 'commander', 1],
    ])
    const gameB = stateWith([
      ['h1-5-0', 'engineer', 1],
      ['h1-5-1', 'mine', 1],
    ])
    const styleA = analyzeOpponentStyles(gameA, 0, records).seats.get(1)
    const styleB = analyzeOpponentStyles(gameB, 0, records).seats.get(1)
    expect(styleA?.bombTendency).toBeCloseTo(1)
    expect(styleB).toEqual(styleA)
  })

  it('进攻型对手：大棋回防加分，深入敌境扣分', () => {
    const game = stateWith([
      [centerNodeId(1, 1), 'commander', 0],
      [homeNodeId(0, 5, 2), 'platoonCommander', 0],
    ])
    const style = baseStyle({ aggression: 0.8 })
    const retreat = styleAdjustment(
      game,
      0,
      { from: centerNodeId(1, 1), to: homeNodeId(0, 5, 2) },
      style,
    )
    const invade = styleAdjustment(
      game,
      0,
      { from: centerNodeId(1, 1), to: homeNodeId(1, 5, 2) },
      style,
    )
    expect(retreat).toBeGreaterThan(0)
    expect(invade).toBeLessThan(0)
  })

  it('防守型对手：工兵不再被强制回撤，小棋不空点探路，中坚棋子稳步压迫', () => {
    const game = stateWith([
      [homeNodeId(0, 4, 0), 'engineer', 0],
      [homeNodeId(0, 4, 1), 'platoonCommander', 0],
      [homeNodeId(0, 4, 2), 'brigadeCommander', 0],
      [homeNodeId(1, 5, 0), 'mine', 1],
    ])
    const style = baseStyle({ aggression: 0.2, defense: 0.8 })
    const engineerForward = styleAdjustment(
      game,
      0,
      { from: homeNodeId(0, 4, 0), to: centerNodeId(2, 1) },
      style,
    )
    const smallForward = styleAdjustment(
      game,
      0,
      { from: homeNodeId(0, 4, 1), to: centerNodeId(2, 0) },
      style,
    )
    const mediumForward = styleAdjustment(
      game,
      0,
      { from: homeNodeId(0, 4, 2), to: centerNodeId(2, 1) },
      style,
    )
    const engineerReposition = styleAdjustment(
      game,
      0,
      { from: homeNodeId(0, 4, 0), to: homeNodeId(0, 5, 0) },
      style,
    )
    const engineerAttack = styleAdjustment(
      game,
      0,
      { from: homeNodeId(0, 4, 0), to: homeNodeId(1, 5, 0) },
      style,
    )
    // 工兵是否前出排雷 / 夺旗交给战术与目标评估，不再被风格规则强制回撤
    expect(engineerForward).toBe(0)
    expect(smallForward).toBeLessThan(0)
    expect(mediumForward).toBeGreaterThan(0)
    expect(engineerReposition).toBe(0)
    // 工兵攻击敌方棋子（可能是地雷 / 炸弹）不受探路惩罚，交给战术评估
    expect(engineerAttack).toBe(0)
  })

  it('炸弹倾向高时，司令进入争夺区扣分', () => {
    const game = stateWith([[centerNodeId(1, 1), 'commander', 0]])
    const style = baseStyle({ bombTendency: 0.8 })
    const risky = styleAdjustment(
      game,
      0,
      { from: centerNodeId(1, 1), to: homeNodeId(1, 5, 2) },
      style,
    )
    expect(risky).toBeLessThan(0)
  })
})
