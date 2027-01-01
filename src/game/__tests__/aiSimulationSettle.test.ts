import { describe, expect, it } from 'vitest'
import { chooseAiMove, isTerminalFlagCapture } from '../ai'
import { buildBelief } from '../aiBelief'
import { refineRootThreats, rootPriorScores, simulateMoveForEval } from '../aiSearch'
import { analyzeThreats } from '../aiThreats'
import { resolveTuning } from '../aiTuning'
import { homeNodeId, nodesById, roadAdjacency } from '../board'
import { applyMove, createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { mulberry32 } from '../setup'
import type { GameState, Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

// 2v2 夺单旗非终局：1 号出局但队友 3 号仍有可动工兵，2 号（己方队友）也有可动工兵
const nonTerminalGhostGame = () =>
  stateWith([
    [homeNodeId(0, 0, 1), 'flag', 0],
    [homeNodeId(0, 1, 1), 'platoonCommander', 1], // 夺旗后应随 1 号出局移除的幽灵棋子
    [homeNodeId(0, 1, 2), 'platoonCommander', 0],
    [homeNodeId(1, 0, 1), 'flag', 1],
    [homeNodeId(1, 1, 1), 'commander', 0],
    [homeNodeId(2, 0, 1), 'flag', 2],
    [homeNodeId(2, 4, 1), 'engineer', 2],
    [homeNodeId(3, 0, 1), 'flag', 3],
    [homeNodeId(3, 4, 1), 'engineer', 3],
  ])

describe('R4A-01 夺旗后模拟结算移除出局座位棋子', () => {
  it('单旗被夺后共享模拟会移除出局座位全部棋子且非终局', () => {
    const game = nonTerminalGhostGame()
    const move = { from: homeNodeId(1, 1, 1), to: homeNodeId(1, 0, 1) }
    expect(isTerminalFlagCapture(game, 1)).toBe(false)
    const simulation = simulateMoveForEval(game, game.board, move)
    expect(simulation.flagCaptured).toBe(true)
    expect(simulation.capturedFlagOwner).toBe(1)
    expect(simulation.state.eliminated[1]).toBe(true)
    expect(simulation.state.board[homeNodeId(0, 1, 1)]).toBeNull()
    expect(simulation.state.winner).toBeNull()
  })

  it('威胁先验不再被已出局座位的幽灵棋子扣分', () => {
    const game = nonTerminalGhostGame()
    const move = { from: homeNodeId(1, 1, 1), to: homeNodeId(1, 0, 1) }
    const actual = applyMove(game, move).state
    expect(actual.eliminated[1]).toBe(true)
    expect(actual.board[homeNodeId(0, 1, 1)]).toBeNull()
    expect(analyzeThreats(actual, 0, actual.board).loss).toBe(0)

    const belief = buildBelief(game, 0, 'open')
    const priorBefore = rootPriorScores(game, 0, [move], belief, [game.board], resolveTuning())
    const priorAfter = [...priorBefore]
    refineRootThreats(game, 0, [move], priorAfter, [game.board], resolveTuning(), 10)
    expect(priorAfter[0]).toBe(priorBefore[0])
  })

  it('启发式与浅层搜索选择夺旗而不是吃幽灵棋子', () => {
    const game = nonTerminalGhostGame()
    const winningMove = { from: homeNodeId(1, 1, 1), to: homeNodeId(1, 0, 1) }
    const actual = applyMove(game, winningMove).state
    expect(actual.board[homeNodeId(0, 1, 1)]).toBeNull()
    expect(actual.winner).toBeNull()
    for (const difficulty of ['heuristic', 'search'] as const) {
      const chosen = chooseAiMove(game, 0, 'open', {
        difficulty,
        rng: mulberry32(1),
        tuning: { endgameSearchMaxPieces: 0 },
        timeBudgetMs: 1000,
      })
      expect(chosen).toEqual(winningMove)
    }
  })
})

describe('R4A-02 推演结算无棋可走淘汰与即时胜着', () => {
  it('结算无棋可走淘汰后终局，启发式与浅层搜索选择即时胜着', () => {
    const centerArrange = (() => {
      const nodes = Object.keys(nodesById).filter((id) => nodesById[id].kind !== 'camp')
      for (const a of nodes) {
        const adj = (roadAdjacency[a] ?? []).filter(
          (b) => b !== a && nodesById[b]?.kind !== 'camp',
        )
        for (const b of adj) {
          for (const c of nodes) {
            if (c === a || c === b) continue
            const adj2 = (roadAdjacency[c] ?? []).filter(
              (d) => d !== c && d !== a && d !== b && nodesById[d]?.kind !== 'camp',
            )
            for (const d of adj2) {
              if (d === a || d === b || d === c) continue
              if (
                nodesById[a].kind === 'hq' ||
                nodesById[b].kind === 'hq' ||
                nodesById[c].kind === 'hq' ||
                nodesById[d].kind === 'hq'
              ) {
                continue
              }
              return { attacker: a, victim: b, engineer: c, mine: d }
            }
          }
        }
      }
      return null
    })()
    expect(centerArrange).not.toBeNull()
    const { attacker, victim, engineer, mine } = centerArrange!
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 0, 3), 'flag', 2],
      [attacker, 'commander', 0],
      [engineer, 'engineer', 0],
      // 1 号最后一枚可动棋子是 victim 上的排长，其余为旗与地雷
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(1, 0, 0), 'mine', 1],
      [homeNodeId(1, 1, 0), 'mine', 1],
      [homeNodeId(1, 1, 2), 'mine', 1],
      [victim, 'platoonCommander', 1],
      [mine, 'mine', 1],
      // 3 号无任何合法着法
      [homeNodeId(3, 0, 1), 'flag', 3],
      [homeNodeId(3, 0, 0), 'mine', 3],
      [homeNodeId(3, 1, 0), 'mine', 3],
      [homeNodeId(3, 1, 2), 'mine', 3],
    ])
    const winningMove = { from: attacker, to: victim }
    const mineMove = { from: engineer, to: mine }
    const legal = getAllLegalMoves(game, 0)
    expect(legal.some((m) => m.from === winningMove.from && m.to === winningMove.to)).toBe(true)
    expect(legal.some((m) => m.from === mineMove.from && m.to === mineMove.to)).toBe(true)
    expect(applyMove(game, winningMove).state.winner).toBe(0)
    expect(applyMove(game, mineMove).state.winner).toBeNull()
    const simulation = simulateMoveForEval(game, game.board, winningMove)
    expect(simulation.state.winner).toBe(0)
    expect(simulation.state.eliminated[1]).toBe(true)
    expect(simulation.state.eliminated[3]).toBe(true)

    for (const difficulty of ['heuristic', 'search'] as const) {
      const chosen = chooseAiMove(game, 0, 'open', {
        difficulty,
        rng: mulberry32(3),
        tuning: { endgameSearchMaxPieces: 0 },
        timeBudgetMs: 500,
      })
      expect(chosen).toEqual(winningMove)
    }
  })
})

describe('R4A-04 isTerminalFlagCapture 与引擎结算口径一致', () => {
  it('夺旗后同回合无棋可走淘汰导致整队覆没时返回 true', () => {
    const flag1 = homeNodeId(1, 0, 1)
    const attacker = homeNodeId(1, 1, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [attacker, 'commander', 0],
      [flag1, 'flag', 1],
      // 2 号（0 号队友）只有旗与地雷，无合法着法
      [homeNodeId(2, 0, 1), 'flag', 2],
      [homeNodeId(2, 0, 0), 'mine', 2],
      [homeNodeId(2, 1, 0), 'mine', 2],
      [homeNodeId(2, 1, 2), 'mine', 2],
      // 3 号（1 号队友）只有旗与地雷，无合法着法
      [homeNodeId(3, 0, 1), 'flag', 3],
      [homeNodeId(3, 0, 0), 'mine', 3],
      [homeNodeId(3, 1, 0), 'mine', 3],
      [homeNodeId(3, 1, 2), 'mine', 3],
    ])
    const move = { from: attacker, to: flag1 }
    expect(applyMove(game, move).state.winner).toBe(0)
    expect(isTerminalFlagCapture(game, 1)).toBe(true)
  })

  it('非终局单旗被夺仍返回 false', () => {
    const game = nonTerminalGhostGame()
    const move = { from: homeNodeId(1, 1, 1), to: homeNodeId(1, 0, 1) }
    expect(applyMove(game, move).state.winner).toBeNull()
    expect(isTerminalFlagCapture(game, 1)).toBe(false)
    expect(isTerminalFlagCapture(game, null)).toBe(false)
  })
})
