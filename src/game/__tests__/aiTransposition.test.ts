import { describe, expect, it } from 'vitest'
import { TranspositionTable, hashGameState } from '../aiTransposition'
import { createGame } from '../engine'
import { createRandomLayouts, mulberry32 } from '../setup'

describe('Zobrist 哈希与置换表', () => {
  it('相同局面哈希一致，换边 / 移动 / 出局会改变哈希', () => {
    const game = createGame(createRandomLayouts(mulberry32(3)))
    const clone = { ...game, board: { ...game.board } }
    const hash = hashGameState(game)
    expect(Number.isSafeInteger(hash)).toBe(true)
    expect(hashGameState(clone)).toBe(hash)

    expect(hashGameState({ ...game, turn: 1 })).not.toBe(hash)
    expect(hashGameState({ ...game, noCaptureMoves: game.noCaptureMoves + 1 })).not.toBe(hash)
    expect(
      hashGameState({ ...game, eliminated: { ...game.eliminated, 0: true } }),
    ).not.toBe(hash)

    const moved = { ...game, board: { ...game.board } }
    const firstNode = Object.keys(moved.board).find((nodeId) => moved.board[nodeId] !== null)
    expect(firstNode).toBeTruthy()
    if (firstNode) moved.board[firstNode] = null
    expect(hashGameState(moved)).not.toBe(hash)
  })

  it('置换表保留更深结果，并限制条目数量', () => {
    const table = new TranspositionTable(4)
    table.store(1, 3, 42, 'exact', { from: 'a', to: 'b' })
    expect(table.probe(1)).toMatchObject({
      depth: 3,
      score: 42,
      bound: 'exact',
      bestMove: { from: 'a', to: 'b' },
    })

    // 更浅的普通结果不覆盖已有的更深结果
    table.store(1, 2, 10, 'lower')
    expect(table.probe(1)?.score).toBe(42)

    // 更深结果可以覆盖
    table.store(1, 5, 50, 'exact')
    expect(table.probe(1)?.score).toBe(50)

    for (let index = 0; index < 10; index += 1) {
      table.store(100 + index, 1, index, 'exact')
    }
    expect(table.size).toBeLessThanOrEqual(4)
    expect(table.size).toBeGreaterThan(0)
  })

  it('无吃子计数为 NaN 等非有限值时回退为有限哈希且不抛异常', () => {
    const game = createGame(createRandomLayouts(mulberry32(3)))
    expect(() => hashGameState({ ...game, noCaptureMoves: Number.NaN })).not.toThrow()
    const nanHash = hashGameState({ ...game, noCaptureMoves: Number.NaN })
    expect(Number.isFinite(nanHash)).toBe(true)
    expect(nanHash).toBe(hashGameState({ ...game, noCaptureMoves: 0 }))
    expect(
      Number.isFinite(
        hashGameState({ ...game, noCaptureMoves: Number.POSITIVE_INFINITY }),
      ),
    ).toBe(true)
  })

  it('不同暗子抽样的同位置棋子会得到不同哈希', () => {
    const boards = createRandomLayouts(mulberry32(11))
    const gameA = createGame(boards)
    const layoutsB = {
      ...boards,
      // 改变一颗敌方棋子的类型，模拟不同暗子粒子
      1: { ...boards[1] },
    }
    const nodeId = Object.keys(layoutsB[1])[0]
    layoutsB[1][nodeId] = layoutsB[1][nodeId] === 'bomb' ? 'engineer' : 'bomb'
    const gameB = createGame(layoutsB)
    expect(hashGameState(gameA)).not.toBe(hashGameState(gameB))
  })
})
