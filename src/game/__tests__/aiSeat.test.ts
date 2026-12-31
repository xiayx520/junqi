import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { AiDifficulty, Seat, VisibilityMode } from '../types'

const SEATS: Seat[] = [0, 1, 2, 3]
const VISIBILITIES: VisibilityMode[] = ['open', 'partner', 'dark']
const DIFFICULTIES: AiDifficulty[] = ['random', 'heuristic', 'search', 'mcts']

const assertMoveForSeat = (
  game: ReturnType<typeof createGame>,
  seat: Seat,
  visibility: VisibilityMode,
  difficulty: AiDifficulty,
  seed: number,
): void => {
  const legal = getAllLegalMoves(game, seat)
  const move = chooseAiMove(game, seat, visibility, {
    difficulty,
    rng: mulberry32(seed),
    timeBudgetMs: 30,
  })
  if (legal.length === 0) {
    expect(move).toBeNull()
    return
  }
  expect(move).not.toBeNull()
  expect(legal.some((item) => item.from === move?.from && item.to === move?.to)).toBe(true)
  const piece = game.board[move!.from]
  expect(piece).not.toBeNull()
  expect(piece!.owner).toBe(seat)
}

describe('BUG-R4: AI 选择着法归属指定座位', () => {
  it.each(DIFFICULTIES)('%s 难度：四个座位 × 三种视角返回本座位合法着法', (difficulty) => {
    const game = createGame(createRandomLayouts(mulberry32(31)))
    // 初始局面 game.turn 固定为 0：座位 1/2/3 均为非当前回合座位
    expect(game.turn).toBe(0)
    for (const visibility of VISIBILITIES) {
      for (const seat of SEATS) {
        assertMoveForSeat(game, seat, visibility, difficulty, seat * 100 + visibility.length)
      }
    }
  })

  it('MCTS 当前回合座位的正常路径在多种子/视角下保持合法', () => {
    for (const seed of [7, 31, 99]) {
      const game = createGame(createRandomLayouts(mulberry32(seed)))
      for (const visibility of VISIBILITIES) {
        assertMoveForSeat(game, game.turn, visibility, 'mcts', seed)
      }
    }
  })

  it('MCTS 非当前回合座位不会返回当前回合方棋子的着法', () => {
    const game = createGame(createRandomLayouts(mulberry32(31)))
    const turn = game.turn
    for (const seat of SEATS) {
      if (seat === turn) continue
      const move = chooseAiMove(game, seat, 'dark', {
        difficulty: 'mcts',
        rng: mulberry32(seat + 7),
        timeBudgetMs: 30,
      })
      expect(move).not.toBeNull()
      const piece = game.board[move!.from]
      expect(piece).not.toBeNull()
      expect(piece!.owner).not.toBe(turn)
      expect(piece!.owner).toBe(seat)
    }
  })
})
