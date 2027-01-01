import { nodesById } from './board.ts'
import { PIECE_ORDER } from './pieces.ts'
import type { GameState, Move } from './types.ts'

type ZobristKey = { hi: number; lo: number }

// 固定种子的 32 位随机数，保证同一进程 / 不同 Worker 的哈希一致
const createRng = (seed: number): (() => number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const randomKey = (rng: () => number): ZobristKey => ({
  hi: Math.floor(rng() * 4294967296) >>> 0,
  lo: Math.floor(rng() * 4294967296) >>> 0,
})

const nodeIds = Object.keys(nodesById)
const nodeIndex = new Map<string, number>()
nodeIds.forEach((nodeId, index) => nodeIndex.set(nodeId, index))

const PIECE_COUNT = PIECE_ORDER.length
const pieceIndex = new Map<string, number>()
PIECE_ORDER.forEach((type, index) => pieceIndex.set(type, index))

const keyRng = createRng(0x9e3779b9)
// 每个兵站 × 4 个座位 × 12 种棋子各有一组异或键
const pieceKeys: ZobristKey[] = []
for (let index = 0; index < nodeIds.length * 4 * PIECE_COUNT; index += 1) {
  pieceKeys.push(randomKey(keyRng))
}
const turnKeys = [0, 1, 2, 3].map(() => randomKey(keyRng))
const eliminatedKeys = [0, 1, 2, 3].map(() => randomKey(keyRng))
const winnerKeys = [0, 1, 2, 3].map(() => randomKey(keyRng))
// 无吃子计数会影响 70 步判和；0..69 及终局阈值 70 必须进入局面键。
const noCaptureKeys = Array.from({ length: 71 }, () => randomKey(keyRng))

/**
 * 局面 Zobrist 哈希：棋子、行动方、出局座位、胜负与无吃子计数。
 * 返回 53 位安全整数，碰撞概率远低于 32 位哈希。
 * 总步数、战报等不影响后续规则结果的字段不参与哈希，便于置换表命中。
 */
export const hashGameState = (state: GameState): number => {
  let hi = 0
  let lo = 0
  for (const nodeId in state.board) {
    const piece = state.board[nodeId]
    if (!piece) continue
    const ni = nodeIndex.get(nodeId)
    if (ni === undefined) continue
    const pi = pieceIndex.get(piece.type)
    if (pi === undefined) continue
    const key = pieceKeys[(ni * 4 + piece.owner) * PIECE_COUNT + pi]
    hi ^= key.hi
    lo ^= key.lo
  }
  const turn = turnKeys[state.turn]
  hi ^= turn.hi
  lo ^= turn.lo
  for (const seat of [0, 1, 2, 3] as const) {
    if (!state.eliminated[seat]) continue
    const key = eliminatedKeys[seat]
    hi ^= key.hi
    lo ^= key.lo
  }
  const winnerIndex =
    state.winner === null ? 0 : state.winner === 'draw' ? 3 : state.winner + 1
  const winner = winnerKeys[winnerIndex]
  hi ^= winner.hi
  lo ^= winner.lo
  const boundedCapture = Number.isFinite(state.noCaptureMoves)
    ? Math.max(0, Math.min(70, Math.trunc(state.noCaptureMoves)))
    : 0
  const noCapture = noCaptureKeys[boundedCapture]
  hi ^= noCapture.hi
  lo ^= noCapture.lo
  return (hi & 0x1fffff) * 4294967296 + lo
}

export type TranspositionBound = 'exact' | 'lower' | 'upper'

export interface TranspositionEntry {
  depth: number
  score: number
  bound: TranspositionBound
  bestMove?: Move
}

/**
 * 置换表：按剩余搜索深度保存精确值 / 上下界。
 * 每个暗子粒子世界必须使用独立的表，避免不同抽样局面互相污染。
 */
export class TranspositionTable {
  private readonly entries = new Map<number, TranspositionEntry>()
  private readonly limit: number

  constructor(limit = 60_000) {
    this.limit = Math.max(1, limit)
  }

  get size(): number {
    return this.entries.size
  }

  clear(): void {
    this.entries.clear()
  }

  probe(key: number): TranspositionEntry | undefined {
    return this.entries.get(key)
  }

  store(
    key: number,
    depth: number,
    score: number,
    bound: TranspositionBound,
    bestMove?: Move,
  ): void {
    const existing = this.entries.get(key)
    // 同一局面已有更深的完整结果时不覆盖；但精确值可以补全较浅的边界记录
    if (existing && existing.depth > depth && !(bound === 'exact' && existing.bound !== 'exact')) {
      return
    }
    if (!existing && this.entries.size >= this.limit) this.entries.clear()
    this.entries.set(key, { depth, score, bound, bestMove })
  }
}
