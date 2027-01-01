import { describe, expect, it } from 'vitest'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { HIDDEN_PIECE_TYPE, maskGameFor } from '../mask'
import { PIECE_DEFS } from '../pieces'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { MoveRecord, Seat, Team } from '../types'
import { canSeePiece, describeRecord, visibleSeats } from '../view'

const names = ['甲', '乙', '丙', '丁']

const record = (overrides: Partial<MoveRecord> = {}): MoveRecord => ({
  index: 1,
  seat: 0,
  from: homeNodeId(0, 1, 1),
  to: homeNodeId(1, 1, 1),
  pieceType: 'companyCommander',
  pieceId: 'piece-1',
  capturedType: 'commander',
  capturedOwner: 1,
  outcome: 'attackerWins',
  commanderDown: false,
  ...overrides,
})

const alive = { 0: false, 1: false, 2: false, 3: false } as Record<Seat, boolean>

describe('战报暗棋信息隔离', () => {
  it('暗棋下我方吃掉对方棋子时只显示「对方棋子」', () => {
    const text = describeRecord(record(), 0, 'dark', names)
    expect(text).toContain('吃掉对方棋子')
    expect(text).not.toContain(PIECE_DEFS.commander.name)
  })

  it('暗棋下队友的棋子同样保持隐藏', () => {
    const text = describeRecord(record({ capturedOwner: 2 }), 0, 'dark', names)
    expect(text).toContain('吃掉对方棋子')
    expect(text).not.toContain(PIECE_DEFS.commander.name)
  })

  it('全明模式可以显示被吃棋子', () => {
    const text = describeRecord(record(), 0, 'open', names)
    expect(text).toContain(`吃掉${PIECE_DEFS.commander.name}`)
  })

  it('双明模式下只显示对家被吃的棋子', () => {
    const teammate = describeRecord(record({ capturedOwner: 2 }), 0, 'partner', names)
    expect(teammate).toContain(`吃掉${PIECE_DEFS.commander.name}`)
    const enemy = describeRecord(record({ capturedOwner: 1 }), 0, 'partner', names)
    expect(enemy).toContain('吃掉对方棋子')
    expect(enemy).not.toContain(PIECE_DEFS.commander.name)
  })

  it('双明模式按自定义阵营判断队友', () => {
    const teams = { 0: 0, 1: 0, 2: 1, 3: 1 } as Record<Seat, 0 | 1>
    const teammate = describeRecord(record({ capturedOwner: 1 }), 0, 'partner', names, {
      teams,
    })
    expect(teammate).toContain(`吃掉${PIECE_DEFS.commander.name}`)
    const enemy = describeRecord(record({ capturedOwner: 3 }), 0, 'partner', names, { teams })
    expect(enemy).toContain('吃掉对方棋子')
    expect(enemy).not.toContain(PIECE_DEFS.commander.name)
  })

  it('双明模式下对位双人的对手互相可见', () => {
    // 联机双人对战：0/2 对位但阵营互斥，双明房间应互相亮棋；空位 1/3 已出局
    const duelTeams = { 0: 0, 1: 0, 2: 1, 3: 0 } as Record<Seat, 0 | 1>
    const eliminated = { 0: false, 1: true, 2: false, 3: true } as Record<Seat, boolean>
    const opponent = describeRecord(record({ capturedOwner: 2 }), 0, 'partner', names, {
      teams: duelTeams,
      eliminated,
    })
    expect(opponent).toContain(`吃掉${PIECE_DEFS.commander.name}`)
  })

  it('双明模式按自定义阵营显示队友并隐藏对位敌人', () => {
    const teams = { 0: 0, 1: 1, 2: 1, 3: 0 } as Record<Seat, Team>
    const eliminated = { 0: false, 1: false, 2: false, 3: false } as Record<Seat, boolean>
    const context = { eliminated, teams }
    const visible = visibleSeats(0, 'partner', context)
    expect([...(visible ?? [])].sort()).toEqual([0, 3])
    expect(visible?.has(2)).toBe(false)
    const enemyPiece = { id: 'e', type: 'commander' as const, owner: 2 as Seat }
    const teammatePiece = { id: 't', type: 'commander' as const, owner: 3 as Seat }
    expect(canSeePiece(enemyPiece, 0, 'partner', alive, context)).toBe(false)
    expect(canSeePiece(teammatePiece, 0, 'partner', alive, context)).toBe(true)
    const enemyRecord = describeRecord(record({ capturedOwner: 2 }), 0, 'partner', names, context)
    expect(enemyRecord).toContain('吃掉对方棋子')
    expect(enemyRecord).not.toContain(PIECE_DEFS.commander.name)
    const teammateRecord = describeRecord(record({ capturedOwner: 3 }), 0, 'partner', names, context)
    expect(teammateRecord).toContain(`吃掉${PIECE_DEFS.commander.name}`)

    const game = createGame(createRandomLayouts(mulberry32(101)), teams)
    const masked = maskGameFor(game, 0, 'partner')
    for (const [nodeId, piece] of Object.entries(game.board)) {
      if (!piece) continue
      if (piece.owner === 0 || piece.owner === 3) {
        expect(masked.board[nodeId]?.type).toBe(piece.type)
      } else {
        expect(masked.board[nodeId]?.type).toBe(HIDDEN_PIECE_TYPE)
        expect(masked.board[nodeId]?.type).not.toBe(piece.type)
      }
    }
  })

  it('双明模式 3:1 阵营少数方只能看到自己', () => {
    const teams = { 0: 0, 1: 0, 2: 0, 3: 1 } as Record<Seat, Team>
    const context = {
      eliminated: { 0: false, 1: false, 2: false, 3: false } as Record<Seat, boolean>,
      teams,
    }
    const visible = visibleSeats(3, 'partner', context)
    expect([...(visible ?? [])].sort()).toEqual([3])
    expect(canSeePiece({ id: 'm', type: 'commander', owner: 1 }, 3, 'partner', alive, context)).toBe(false)
  })

  it('自己出局后队友明牌，敌方仍不显示棋种', () => {
    const context = { eliminated: { ...alive, 0: true } }
    const teammate = describeRecord(record({ capturedOwner: 2 }), 0, 'dark', names, context)
    expect(teammate).toContain(`吃掉${PIECE_DEFS.commander.name}`)
    const enemy = describeRecord(record({ capturedOwner: 1 }), 0, 'dark', names, context)
    expect(enemy).toContain('吃掉对方棋子')
    expect(enemy).not.toContain(PIECE_DEFS.commander.name)
  })

  it('敌方暗子行棋时不会公开进攻方或被吃棋子的棋种', () => {
    const text = describeRecord(
      record({ seat: 1, capturedOwner: 0, capturedType: 'commander' }),
      0,
      'dark',
      names,
    )
    expect(text).toContain('行棋，吃掉一子')
    expect(text).not.toContain(PIECE_DEFS.commander.name)
  })

  it('炸弹炸毁军旗时全明与暗棋战报均公开提示军旗被毁', () => {
    const bombFlag = record({
      pieceType: 'bomb',
      capturedType: 'flag',
      capturedOwner: 1,
      outcome: 'bothDie',
      flagDown: true,
    })
    const openText = describeRecord(bombFlag, 0, 'open', names)
    expect(openText).toContain('同归于尽，军旗被炸毁')
    expect(describeRecord({ ...bombFlag, seat: 1 }, 0, 'dark', names)).toBe(
      '乙 行棋，双方同归于尽，军旗被炸毁',
    )
  })

  it('进行中的公开旁观隐藏棋子与战报棋种，结算全知逻辑不受影响', () => {
    const flags = { 0: false, 1: true, 2: false, 3: false }
    const commander = { id: 'p1', type: 'commander' as const, owner: 1 as Seat }
    expect(canSeePiece(commander, null, 'dark', flags, { publicOnly: true })).toBe(false)
    expect(
      canSeePiece({ ...commander, type: 'flag' }, null, 'dark', flags, { publicOnly: true }),
    ).toBe(true)
    expect(canSeePiece(commander, null, 'open', flags, { publicOnly: true })).toBe(true)
    expect(canSeePiece(commander, null, 'dark', flags)).toBe(true)

    const text = describeRecord(
      record({ seat: 1, pieceType: 'commander' }),
      null,
      'dark',
      names,
      { publicOnly: true },
    )
    expect(text).toBe('乙 行棋，吃掉一子')
    expect(text).not.toContain(PIECE_DEFS.commander.name)
  })
})
