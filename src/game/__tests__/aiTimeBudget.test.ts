import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { buildBelief, createBeliefSampler } from '../aiBelief'
import { chooseMcts } from '../aiSearch'
import { createAiGameLayouts } from '../aiLayout'
import { applyMove, createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { mulberry32 } from '../setup'
import type { GameState, MoveRecord } from '../types'

// 构造与性能探针一致的中盘局面（30 步启发式暗棋，带完整战报）
const buildMidgame = (): { game: GameState; records: MoveRecord[] } => {
  const rng = mulberry32((101 ^ 0x9e3779b9) >>> 0)
  let game = createGame(createAiGameLayouts(mulberry32(101)))
  const records: MoveRecord[] = []
  for (let i = 0; i < 30 && game.winner === null; i += 1) {
    const move = chooseAiMove(game, game.turn, 'dark', {
      difficulty: 'heuristic',
      rng,
      records,
      layoutPrior: 'ai',
      layoutPriorSeats: [1, 2, 3],
      timeBudgetMs: 120,
    })
    if (!move) break
    const result = applyMove(game, move)
    game = result.state
    records.push(result.record)
  }
  return { game, records }
}

// 确定性虚拟时钟：每次读取推进固定步长，预算覆盖前置开销与搜索循环
const createFakeClock = (stepMs: number) => {
  let current = 1000
  const clock = () => {
    current += stepMs
    return current
  }
  return { clock, read: () => current }
}

describe('AI 统一时间预算', () => {
  it('MCTS 前置开销与搜索循环共用同一 deadline，虚拟时钟下按预算停止', () => {
    const { game, records } = buildMidgame()
    const stepMs = 0.25
    const budget = 30
    const { clock, read } = createFakeClock(stepMs)
    const start = clock()
    const move = chooseAiMove(game, game.turn, 'dark', {
      difficulty: 'mcts',
      rng: mulberry32(7),
      records,
      layoutPrior: 'ai',
      layoutPriorSeats: [1, 2, 3],
      timeBudgetMs: budget,
      clock,
    })
    const elapsed = read() - start
    expect(move).not.toBeNull()
    expect(getAllLegalMoves(game, game.turn)).toContainEqual(move)
    // 各阶段前都有 deadline 检查，虚拟时钟余量仅来自少数几次时钟读取
    expect(elapsed).toBeLessThanOrEqual(budget + stepMs * 8)
  })

  it('相同虚拟时钟与随机种子产生完全一致的着法（不破坏确定性）', () => {
    const { game, records } = buildMidgame()
    const run = () => {
      const { clock } = createFakeClock(0.25)
      return chooseAiMove(game, game.turn, 'dark', {
        difficulty: 'mcts',
        rng: mulberry32(42),
        records,
        layoutPrior: 'ai',
        layoutPriorSeats: [1, 2, 3],
        timeBudgetMs: 30,
        clock,
      })
    }
    expect(run()).toEqual(run())
  })

  it('chooseMcts 在 deadline 已过时直接返回合法先验着法，不再做模拟', () => {
    const { game, records } = buildMidgame()
    const belief = buildBelief(game, game.turn, 'dark', [], records, {
      layoutPrior: 'ai',
      layoutPriorSeats: [1, 2, 3],
    })
    const sampler = createBeliefSampler(game, belief, mulberry32(3), { poolSize: 64 })
    let current = 5000
    const clock = () => current
    const move = chooseMcts(
      game,
      game.turn,
      belief,
      mulberry32(3),
      100,
      4000,
      sampler,
      undefined,
      undefined,
      records,
      5000,
      clock,
    )
    expect(move).not.toBeNull()
    expect(getAllLegalMoves(game, game.turn)).toContainEqual(move)
    expect(current).toBe(5000)
  })

  it('真实时钟下 50/100/300ms 档 MCTS 单步实测不超过预算 + 合理容差', () => {
    const { game, records } = buildMidgame()
    const tolerance = 25
    for (const budget of [50, 100, 300]) {
      for (let i = 0; i < 3; i += 1) {
        const started = performance.now()
        const move = chooseAiMove(game, game.turn, 'dark', {
          difficulty: 'mcts',
          rng: mulberry32(100 + i),
          records,
          layoutPrior: 'ai',
          layoutPriorSeats: [1, 2, 3],
          timeBudgetMs: budget,
        })
        const elapsed = performance.now() - started
        expect(move).not.toBeNull()
        expect(elapsed).toBeLessThanOrEqual(budget + tolerance)
      }
    }
  }, 20000)
})
