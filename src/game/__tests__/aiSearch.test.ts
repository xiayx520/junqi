import { describe, expect, it } from 'vitest'
import { buildBelief, createBeliefSampler } from '../aiBelief'
import {
  applyFast,
  chooseMcts,
  createPuctNode,
  eliminateSeatFast,
  quiescence,
  runPuctSimulation,
  type PuctNode,
  type PuctSimulationOptions,
} from '../aiSearch'
import { TranspositionTable } from '../aiTransposition'
import { centerNodeId, homeNodeId } from '../board'
import { createGame, eliminateSeat } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { GameState, Layout, Move, PieceType, Seat, Team } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

describe('PUCT 与吃子静态搜索', () => {
  it('静态搜索会计算反吃损失，而不是只看眼前吃子', () => {
    const game = stateWith([
      [centerNodeId(2, 1), 'divisionCommander', 0],
      [centerNodeId(1, 1), 'commander', 1],
    ])
    // 轮到敌方，敌司令可以吃掉我方师长
    const state: GameState = { ...game, turn: 1 }
    const stand = quiescence(state, 0, -Infinity, Infinity, { depth: 0 })
    const searched = quiescence(state, 0, -Infinity, Infinity, { depth: 4 })
    expect(searched).toBeLessThan(stand - 30)
  })

  it('PUCT 会避开会被立即反吃的亏本交换', () => {
    const capture = { from: homeNodeId(0, 5, 2), to: centerNodeId(2, 1) }
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'divisionCommander', 0],
      [homeNodeId(0, 4, 0), 'platoonCommander', 0],
      [centerNodeId(2, 1), 'platoonCommander', 1],
      [centerNodeId(1, 1), 'commander', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const rng = mulberry32(5)
    const sampler = createBeliefSampler(game, belief, rng, { poolSize: 16 })
    const move = chooseMcts(game, 0, belief, rng, 300, 4000, sampler)
    expect(move).not.toBeNull()
    expect(move).not.toEqual(capture)
  })

  it('PUCT 在暗棋信念下返回合法着法', () => {
    const game = createGame(createRandomLayouts(mulberry32(9)))
    const seat = game.turn
    const belief = buildBelief(game, seat, 'dark')
    const rng = mulberry32(2)
    const sampler = createBeliefSampler(game, belief, rng, { poolSize: 16 })
    const move = chooseMcts(game, seat, belief, rng, 120, 500, sampler)
    const legal = getAllLegalMoves(game, seat)
    expect(move).not.toBeNull()
    expect(legal.some((item) => item.from === move?.from && item.to === move?.to)).toBe(true)
  })

  it('共享信息集 PUCT 能找到直接夺旗着法', () => {
    const game = stateWith([
      [homeNodeId(0, 1, 1), 'commander', 0],
      [homeNodeId(0, 0, 1), 'flag', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const rng = mulberry32(3)
    const move = chooseMcts(game, 0, belief, rng, 120, 120)
    expect(move).toEqual({ from: homeNodeId(0, 1, 1), to: homeNodeId(0, 0, 1) })
  })

  it('无棋可走座位按正式引擎出局语义结算', () => {
    const game = stateWith([
      [homeNodeId(0, 5, 2), 'engineer', 0],
      [homeNodeId(1, 5, 2), 'platoonCommander', 1],
      [homeNodeId(2, 0, 1), 'flag', 2],
      [homeNodeId(2, 1, 1), 'mine', 2],
      [homeNodeId(3, 5, 2), 'platoonCommander', 3],
    ])
    const state: GameState = { ...game, turn: 2 }
    const expected = eliminateSeat(state, 2)
    const actual = eliminateSeatFast(state, 2)
    expect(actual).toEqual(expected)
    expect(state.eliminated[2]).toBe(false)
  })

  it('共享树推演不会在队友暗子为地雷/军旗/已出局的世界移动队友非法棋子', () => {
    const teammateNode = homeNodeId(2, 5, 2)
    const seat0Move = { from: homeNodeId(0, 5, 2), to: homeNodeId(0, 4, 2) }
    const seat1Move = { from: homeNodeId(1, 5, 2), to: homeNodeId(1, 4, 2) }
    const teammateMove = { from: teammateNode, to: homeNodeId(2, 4, 2) }
    const seat3Node = homeNodeId(3, 5, 2)

    const baseGame = () =>
      stateWith([
        [homeNodeId(0, 5, 2), 'engineer', 0],
        [homeNodeId(1, 5, 2), 'platoonCommander', 1],
        [teammateNode, 'platoonCommander', 2],
        [seat3Node, 'platoonCommander', 3],
      ])

    const withTeammateVariant = (variant: 'mine' | 'flag' | 'eliminated'): GameState => {
      const game = baseGame()
      if (variant === 'eliminated') {
        game.board = { ...game.board, [teammateNode]: null }
        game.eliminated = { ...game.eliminated, 2: true }
        return game
      }
      const piece = game.board[teammateNode]
      game.board = {
        ...game.board,
        [teammateNode]: piece ? { ...piece, type: variant } : null,
      }
      return game
    }

    const buildTree = () => {
      const root = createPuctNode(0, null, 1)
      root.expanded = true
      const node1 = createPuctNode(1, seat0Move, 1)
      node1.expanded = true
      const node2 = createPuctNode(2, seat1Move, 1)
      node2.expanded = true
      const teammateChild = createPuctNode(3, teammateMove, 1)
      node2.children = [teammateChild]
      node1.children = [node2]
      root.children = [node1]
      return { root, node1, node2, teammateChild }
    }

    const options = (seed: number): PuctSimulationOptions => ({
      seat: 0,
      rootTeam: 0 as Team,
      maxDepth: 3,
      deadline: Number.POSITIVE_INFINITY,
      table: new TranspositionTable(1024),
      rng: mulberry32(seed),
      puctC: 80,
      quiescenceDepth: 0,
      quiescenceEndgameDepth: 0,
    })

    // 世界 A：队友是普通棋子，共享子节点中的队友着法合法，应被正常访问
    const shared = buildTree()
    runPuctSimulation(shared.root, baseGame(), options(1))
    expect(shared.root.visits).toBe(1)
    expect(shared.teammateChild.visits).toBe(1)

    // 世界 B：队友是地雷，同一共享子节点在当前世界非法，不能继续使用或截断后直接估值
    const mineWorld = withTeammateVariant('mine')
    const mineSnapshot = structuredClone(mineWorld)
    runPuctSimulation(shared.root, mineWorld, options(2))
    expect(mineWorld).toEqual(mineSnapshot)
    expect(shared.teammateChild.visits).toBe(1)
    expect(shared.root.visits).toBe(2)

    const afterMineSeat1 = applyFast(applyFast(mineWorld, seat0Move), seat1Move)
    expect(afterMineSeat1.turn).toBe(3)
    const mineLegal = getAllLegalMoves(afterMineSeat1, afterMineSeat1.turn)
    const chosenInMine = shared.node2.children?.find(
      (child) => child !== shared.teammateChild && child.visits > 0,
    )
    expect(chosenInMine).toBeDefined()
    expect(chosenInMine?.visits).toBeGreaterThan(0)
    expect(chosenInMine?.move).not.toEqual(teammateMove)
    expect(
      mineLegal.some(
        (move) => move.from === chosenInMine?.move?.from && move.to === chosenInMine?.move?.to,
      ),
    ).toBe(true)

    // 军旗与已出局世界：同样跳过队友非法共享子节点并动态补选当前回合合法着法
    for (const variant of ['flag', 'eliminated'] as const) {
      const tree = buildTree()
      const world = withTeammateVariant(variant)
      runPuctSimulation(tree.root, world, options(3))
      expect(tree.teammateChild.visits).toBe(0)
      const afterSeat1 = applyFast(applyFast(world, seat0Move), seat1Move)
      const legal = getAllLegalMoves(afterSeat1, afterSeat1.turn)
      const selected = tree.node2.children?.find((child: PuctNode) => child.visits > 0)
      expect(selected).toBeDefined()
      expect(
        legal.some(
          (move: Move) => move.from === selected?.move?.from && move.to === selected?.move?.to,
        ),
      ).toBe(true)
    }
  })
})
