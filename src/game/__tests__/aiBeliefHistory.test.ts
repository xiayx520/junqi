import { describe, expect, it } from 'vitest'
import { buildBelief } from '../aiBelief'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { PIECE_DEFS } from '../pieces'
import type { Layout, MoveRecord, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

describe('暗子信念全量战报约束', () => {
  it('较早战报也能缩小暗子可能棋种，不只依赖最新一步', () => {
    const enemyNode = homeNodeId(0, 2, 0)
    const attackFrom = homeNodeId(0, 2, 1)
    const layouts = emptyLayouts()
    layouts[1][enemyNode] = 'commander'
    const game = createGame(layouts)
    const enemyPiece = game.board[enemyNode]
    expect(enemyPiece).not.toBeNull()

    const historyRecord: MoveRecord = {
      index: 1,
      seat: 1,
      from: attackFrom,
      to: enemyNode,
      pieceType: 'commander',
      pieceId: enemyPiece!.id,
      capturedType: 'companyCommander',
      capturedOwner: 0,
      outcome: 'attackerWins',
      commanderDown: false,
    }
    const latestRecord: MoveRecord = {
      index: 2,
      seat: 0,
      from: homeNodeId(0, 4, 0),
      to: homeNodeId(0, 3, 0),
      pieceType: 'platoonCommander',
      pieceId: 'not-on-board',
      capturedType: null,
      capturedOwner: null,
      outcome: 'move',
      commanderDown: false,
    }
    game.record = latestRecord

    const belief = buildBelief(game, 0, 'dark', [], [historyRecord, latestRecord])
    const allowed = belief.seats.get(1)?.allowed.get(enemyNode) ?? []
    expect(allowed.length).toBeGreaterThan(0)
    expect(
      allowed.every(
        (type) => PIECE_DEFS[type].rank > PIECE_DEFS.companyCommander.rank,
      ),
    ).toBe(true)
  })

  it('双人自定义阵营下队友棋子按 teams 视为可见', () => {
    const layouts = emptyLayouts()
    layouts[0][homeNodeId(0, 5, 2)] = 'commander'
    layouts[1][homeNodeId(1, 5, 2)] = 'commander'
    const game = createGame(layouts)
    game.teams = { 0: 0, 1: 0, 2: 1, 3: 1 }
    const belief = buildBelief(game, 0, 'partner')
    expect(belief.hidden.has(1)).toBe(false)
  })

  it('只有工兵能走的铁路直角弯会锁定为工兵', () => {
    // 从前沿铁路拐进侧边铁路必须经过直角路口，普通棋子不能转向
    const from = homeNodeId(0, 5, 1)
    const to = homeNodeId(0, 4, 0)
    const layouts = emptyLayouts()
    layouts[1][to] = 'commander'
    const game = createGame(layouts)
    const piece = game.board[to]
    expect(piece).not.toBeNull()
    const record: MoveRecord = {
      index: 1,
      seat: 1,
      from,
      to,
      pieceType: 'commander',
      pieceId: piece!.id,
      capturedType: null,
      capturedOwner: null,
      outcome: 'move',
      commanderDown: false,
    }
    const belief = buildBelief(game, 0, 'dark', [], [record])
    expect(belief.seats.get(1)?.allowed.get(to)).toEqual(['engineer'])
  })

  it('吃掉地雷并存活会锁定为工兵', () => {
    const mineNode = homeNodeId(0, 2, 1)
    const layouts = emptyLayouts()
    layouts[1][mineNode] = 'commander'
    const game = createGame(layouts)
    const piece = game.board[mineNode]
    expect(piece).not.toBeNull()
    const record: MoveRecord = {
      index: 1,
      seat: 1,
      from: homeNodeId(1, 5, 0),
      to: mineNode,
      pieceType: 'engineer',
      pieceId: piece!.id,
      capturedType: 'mine',
      capturedOwner: 0,
      outcome: 'attackerWins',
      commanderDown: false,
    }
    const belief = buildBelief(game, 0, 'dark', [], [record])
    expect(belief.seats.get(1)?.allowed.get(mineNode)).toEqual(['engineer'])
  })

  it('移动次数越多，暗子是炸弹的抽样权重越低', () => {
    const to = homeNodeId(0, 4, 1)
    const layouts = emptyLayouts()
    layouts[1][to] = 'companyCommander'
    const game = createGame(layouts)
    const piece = game.board[to]
    expect(piece).not.toBeNull()
    const records: MoveRecord[] = [1, 2, 3].map((index) => ({
      index,
      seat: 1,
      // 公路相邻移动，不会触发工兵的铁路弯道推断
      from: homeNodeId(0, 4, 2),
      to,
      pieceType: 'companyCommander',
      pieceId: piece!.id,
      capturedType: null,
      capturedOwner: null,
      outcome: 'move',
      commanderDown: false,
    }))
    const belief = buildBelief(game, 0, 'dark', [], records)
    const weights = belief.seats.get(1)?.weights.get(to)
    expect(weights?.bomb).toBeCloseTo(0.65 ** 3)
  })
})
