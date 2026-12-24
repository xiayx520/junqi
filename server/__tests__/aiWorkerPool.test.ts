import { afterEach, describe, expect, it } from 'vitest'
import { createGame } from '../../src/game/engine'
import { getAllLegalMoves } from '../../src/game/moves'
import { createRandomLayouts } from '../../src/game/setup'
import type { GameState } from '../../src/game/types'
import { AiWorkerPool } from '../aiWorkerPool'

const pools: AiWorkerPool[] = []
const job = (game: GameState, timeBudgetMs: number) => ({
  game,
  seat: 0 as const,
  visibility: 'open' as const,
  records: [],
  timeBudgetMs,
})

const createPool = (maxWorkers: number, maxQueue: number) => {
  const pool = new AiWorkerPool({ maxWorkers, maxQueue, jobTimeoutMs: 10_000 })
  pools.push(pool)
  return pool
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()))
})

describe('服务端 AI Worker 池', () => {
  it('搜索期间主事件循环继续处理定时器，返回合法着法', async () => {
    const game = createGame(createRandomLayouts())
    const pool = createPool(1, 1)
    let ticks = 0
    const timer = setInterval(() => {
      ticks += 1
    }, 10)
    try {
      const handle = pool.submit(job(game, 200))
      expect(handle).not.toBeNull()
      const move = await handle!.result
      expect(move).not.toBeNull()
      expect(
        getAllLegalMoves(game, 0).some(
          (candidate) => candidate.from === move?.from && candidate.to === move?.to,
        ),
      ).toBe(true)
      expect(ticks).toBeGreaterThan(0)
    } finally {
      clearInterval(timer)
    }
  }, 15_000)

  it('Worker 与队列均满载时立即拒绝新任务', async () => {
    const game = createGame(createRandomLayouts())
    const pool = createPool(1, 0)
    const first = pool.submit(job(game, 400))
    expect(first).not.toBeNull()
    expect(pool.submit(job(game, 400))).toBeNull()
    expect(await first!.result).not.toBeNull()
  }, 15_000)

  it('关闭池会终止计算并释放等待中的调用方', async () => {
    const game = createGame(createRandomLayouts())
    const pool = createPool(1, 1)
    const handle = pool.submit(job(game, 1000))
    expect(handle).not.toBeNull()
    await pool.close()
    expect(await handle!.result).toBeNull()
  })
})
