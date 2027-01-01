import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { buildBelief, createBeliefSampler, sampleBoardFromBelief } from '../aiBelief'
import { homeNodeId, hqNodeIds, nodesById } from '../board'
import { applyMove, createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { PIECE_DEFS } from '../pieces'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { GameState, Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

describe('单机 AI', () => {
  it('没有合法着法时返回 null', () => {
    const game = createGame(emptyLayouts())
    expect(chooseAiMove(game, 0, 'open')).toBeNull()
  })

  it('暗棋 buildBelief 与 chooseAiMove 遇到棋盘未知节点不抛 TypeError', () => {
    const game = createGame(createRandomLayouts(mulberry32(7)))
    const broken: GameState = {
      ...game,
      board: {
        ...game.board,
        'not-a-node': { id: 'ghost', type: 'platoonCommander', owner: 1 },
      },
    }
    expect(() => buildBelief(broken, 0, 'dark')).not.toThrow()
    expect(() =>
      chooseAiMove(broken, 0, 'dark', { difficulty: 'heuristic', rng: mulberry32(1) }),
    ).not.toThrow()
  })

  it('tuning 极端世界数下 MCTS 不崩溃', () => {
    const game = createGame(createRandomLayouts(mulberry32(9)))
    for (const mctsWorlds of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        chooseAiMove(game, 0, 'open', {
          difficulty: 'mcts',
          rng: mulberry32(3),
          timeBudgetMs: 50,
          tuning: { mctsWorlds, mctsMaxIterations: 50 },
        }),
      ).not.toThrow()
    }
  })

  it('能抓住可吃掉的军旗', () => {
    const game = stateWith([
      ['h0-5-2', 'commander', 0],
      ['k2-1', 'flag', 1],
    ])
    const move = chooseAiMove(game, 0, 'open', mulberry32(1))
    expect(move).toEqual({ from: 'h0-5-2', to: 'k2-1' })
  })

  it('深度搜索同样能抓住可吃掉的军旗', () => {
    const game = stateWith([
      ['h0-5-2', 'commander', 0],
      ['k2-1', 'flag', 1],
    ])
    const move = chooseAiMove(game, 0, 'open', {
      difficulty: 'mcts',
      rng: mulberry32(1),
      timeBudgetMs: 120,
    })
    expect(move).toEqual({ from: 'h0-5-2', to: 'k2-1' })
  })

  it('启发式评估会避开明显会被吃掉的落点', () => {
    // 我方排长前方相邻是敌方师长：全明模式下不应走上去送子
    const game = stateWith([
      ['h0-4-2', 'platoonCommander', 0],
      ['h0-4-0', 'battalionCommander', 0],
      ['k1-0', 'divisionCommander', 1],
    ])
    const move = chooseAiMove(game, 0, 'open', {
      difficulty: 'heuristic',
      rng: mulberry32(3),
    })
    expect(move).not.toBeNull()
    // k1-0 与 h0-4-2 相邻，走上去会被师长吃掉，应该被避开
    expect(move).not.toEqual({ from: 'h0-4-2', to: 'k1-0' })
  })

  it('暗棋局面下不读取敌方真实棋种', () => {
    const make = (hidden: [PieceType, PieceType]) =>
      stateWith([
        ['h0-5-2', 'commander', 0],
        ['h0-4-2', 'engineer', 0],
        ['k2-1', hidden[0], 1],
        ['k1-1', hidden[1], 1],
      ])

    const a = chooseAiMove(make(['commander', 'bomb']), 0, 'dark', mulberry32(99))
    const b = chooseAiMove(make(['platoonCommander', 'mine']), 0, 'dark', mulberry32(99))

    expect(a).not.toBeNull()
    expect(a).toEqual(b)
  })

  it('三种明暗模式下返回的着法都合法', () => {
    const game = createGame(createRandomLayouts(mulberry32(7)))
    for (const visibility of ['open', 'partner', 'dark'] as const) {
      for (const seat of [0, 1, 2, 3] as const) {
        const legal = getAllLegalMoves(game, seat)
        const move = chooseAiMove(game, seat, visibility, mulberry32(seat + 10))
        expect(legal.length).toBeGreaterThan(0)
        expect(move).not.toBeNull()
        expect(
          legal.some((item) => item.from === move?.from && item.to === move?.to),
        ).toBe(true)
      }
    }
  })

  it('四暗模式自走多个回合保持稳定', () => {
    let game = createGame(createRandomLayouts(mulberry32(2026)))
    const rng = mulberry32(88)
    for (let step = 0; step < 24 && game.winner === null; step += 1) {
      const seat = game.turn
      const move = chooseAiMove(game, seat, 'dark', rng)
      const legal = getAllLegalMoves(game, seat)
      expect(move).not.toBeNull()
      expect(legal.some((item) => item.from === move?.from && item.to === move?.to)).toBe(true)
      if (!move) break
      game = applyMove(game, move).state
    }
    expect(game.moveCount).toBeGreaterThan(0)
  })

  it('四种难度都能返回合法着法', () => {
    const game = createGame(createRandomLayouts(mulberry32(7)))
    const legal = getAllLegalMoves(game, game.turn)
    expect(legal.length).toBeGreaterThan(0)
    for (const difficulty of ['random', 'heuristic', 'search', 'mcts'] as const) {
      const move = chooseAiMove(game, game.turn, 'dark', {
        difficulty,
        rng: mulberry32(100),
        timeBudgetMs: 30,
      })
      expect(move).not.toBeNull()
      expect(legal.some((item) => item.from === move?.from && item.to === move?.to)).toBe(true)
    }
  })

  it('暗子信念：军旗只落在大本营，移动过的棋子不会是军旗或地雷', () => {
    const hq = hqNodeIds.find((nodeId) => nodesById[nodeId].seat === 1)
    expect(hq).toBeTruthy()
    const normal = homeNodeId(1, 2, 0)
    const moved = homeNodeId(1, 3, 0)
    const game = stateWith([
      [hq as string, 'flag', 1],
      [normal, 'mine', 1],
      [moved, 'bomb', 1],
      [homeNodeId(0, 5, 2), 'platoonCommander', 0],
    ])
    const movedPiece = game.board[moved]
    expect(movedPiece).not.toBeNull()
    game.record = {
      index: 1,
      seat: 1,
      from: moved,
      to: normal,
      pieceType: 'platoonCommander',
      pieceId: movedPiece!.id,
      capturedType: null,
      capturedOwner: null,
      outcome: 'move',
      commanderDown: false,
    }

    const belief = buildBelief(game, 0, 'dark', [])
    const rng = mulberry32(5)
    for (let i = 0; i < 40; i += 1) {
      const board = sampleBoardFromBelief(game, belief, rng)
      const flags = [hq as string, normal, moved].filter(
        (nodeId) => board[nodeId]?.type === 'flag',
      )
      expect(flags.length).toBeLessThanOrEqual(1)
      for (const nodeId of flags) expect(nodesById[nodeId].kind).toBe('hq')
      expect(board[moved]?.type).not.toBe('flag')
      expect(board[moved]?.type).not.toBe('mine')
    }
  })

  it('根据战报推断：击败我方连长的暗子不可能是更小的棋种', () => {
    const ourNode = homeNodeId(0, 4, 2)
    const enemyNode = homeNodeId(1, 4, 2)
    const game = stateWith([
      [ourNode, 'companyCommander', 0],
      [enemyNode, 'commander', 1],
    ])
    const ourPiece = game.board[ourNode]
    game.record = {
      index: 3,
      seat: 0,
      from: ourNode,
      to: enemyNode,
      pieceType: 'companyCommander',
      pieceId: ourPiece!.id,
      capturedType: null,
      capturedOwner: null,
      outcome: 'defenderWins',
      commanderDown: false,
    }

    const belief = buildBelief(game, 0, 'dark', [])
    const rng = mulberry32(11)
    for (let i = 0; i < 30; i += 1) {
      const board = sampleBoardFromBelief(game, belief, rng)
      const type = board[enemyNode]?.type as PieceType
      const beatsCompany = type === 'mine' || PIECE_DEFS[type].rank > 3
      expect(beatsCompany).toBe(true)
    }
  })

  it('信念抽样遵守军旗与地雷落点约束，并完整使用剩余棋种', () => {
    const game = createGame(createRandomLayouts(mulberry32(31)))
    const belief = buildBelief(game, 0, 'dark')
    const rng = mulberry32(2026)
    for (let round = 0; round < 25; round += 1) {
      const board = sampleBoardFromBelief(game, belief, rng)
      belief.seats.forEach((seatBelief) => {
        const sampled: Partial<Record<PieceType, number>> = {}
        for (const nodeId of seatBelief.nodes) {
          const type = board[nodeId]?.type as PieceType | undefined
          expect(type).toBeTruthy()
          if (!type) continue
          sampled[type] = (sampled[type] ?? 0) + 1
          if (type === 'flag') expect(nodesById[nodeId].kind).toBe('hq')
          if (type === 'mine') expect(nodesById[nodeId].r).toBeLessThanOrEqual(1)
        }
        for (const [type, expected] of Object.entries(seatBelief.counts)) {
          expect(sampled[type as PieceType] ?? 0).toBe(expected)
        }
      })
    }
  })

  it('2v2 下夺单旗不是终局，启发式与浅层搜索都不会贪夺单旗被反杀', () => {
    const entries: Array<[string, PieceType, Seat]> = [
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 1, 0), 'companyCommander', 0],
      [homeNodeId(1, 1, 1), 'commander', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(0, 1, 1), 'platoonCommander', 3],
    ]
    // 补足不可动棋子使总棋子数 >14，避开极小残局精确搜索
    for (let index = 0; index < 10; index += 1) {
      entries.push([
        homeNodeId(2, Math.floor(index / 5), index % 5),
        'mine',
        2,
      ])
    }
    const base = stateWith(entries)
    const game: GameState = {
      ...base,
      eliminated: { ...base.eliminated, 2: true },
    }
    for (const difficulty of ['heuristic', 'search'] as const) {
      const move = chooseAiMove(game, 0, 'open', {
        difficulty,
        rng: mulberry32(7),
      })
      expect(move).toEqual({
        from: homeNodeId(0, 1, 0),
        to: homeNodeId(0, 1, 1),
      })
    }
  })

  it('粒子滤波采样器保持信念约束，并可连续产出候选局面', () => {
    const game = createGame(createRandomLayouts(mulberry32(77)))
    const belief = buildBelief(game, 0, 'dark')
    const sampler = createBeliefSampler(game, belief, mulberry32(9), { poolSize: 48 })
    for (let round = 0; round < 40; round += 1) {
      const board = sampler()
      belief.seats.forEach((seatBelief) => {
        for (const nodeId of seatBelief.nodes) {
          const type = board[nodeId]?.type as PieceType | undefined
          expect(type).toBeTruthy()
          if (type === 'flag') expect(nodesById[nodeId].kind).toBe('hq')
          if (type === 'mine') expect(nodesById[nodeId].r).toBeLessThanOrEqual(1)
        }
      })
    }
  })
})
