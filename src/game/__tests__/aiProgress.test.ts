import { describe, expect, it } from 'vitest'
import { chooseAiMove } from '../ai'
import { OPENING_RULES, buildOpeningContext } from '../aiBook'
import { buildBelief } from '../aiBelief'
import { distanceToFlag } from '../aiEval'
import { offenseObjectiveBonus, repetitionPenalty } from '../aiTactics'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { mulberry32 } from '../setup'
import type { GameState, Layout, MoveRecord, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

const record = (
  index: number,
  seat: Seat,
  pieceId: string,
  pieceType: PieceType,
  from: string,
  to: string,
): MoveRecord => ({
  index,
  seat,
  pieceId,
  pieceType,
  from,
  to,
  capturedType: null,
  capturedOwner: null,
  outcome: 'move',
  commanderDown: false,
})

describe('走子历史防折返与中盘推进', () => {
  it('本座位的上一步已由其他座位覆盖时，仍能识别原路折返', () => {
    const attackerNode = homeNodeId(0, 4, 2)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [attackerNode, 'companyCommander', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
    ])
    const attacker = game.board[attackerNode]!
    const move = getAllLegalMoves(game, 0).find((item) => item.from === attackerNode)
    expect(move).toBeDefined()
    if (!move) return
    const other = record(2, 1, 'enemy-1', 'platoonCommander', homeNodeId(1, 3, 2), homeNodeId(1, 4, 2))
    const records = [
      record(1, 0, attacker.id, attacker.type, move.to, move.from),
      other,
    ]
    // 全场最近一步来自敌方座位，旧的 game.record?.seat === seat 判断会失效
    game.record = other
    game.lastMove = { from: other.from, to: other.to }
    const belief = buildBelief(game, 0, 'open')
    expect(repetitionPenalty(game, 0, move, belief, records)).toBeLessThanOrEqual(-14)
    expect(repetitionPenalty(game, 0, move, belief, undefined)).toBe(0)
  })

  it('回到同一枚棋子近期走过的旧位会扣分，吃子着法不受此限制', () => {
    const current = homeNodeId(0, 2, 2)
    const visited = homeNodeId(0, 4, 2)
    const enemy = homeNodeId(1, 0, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [current, 'companyCommander', 0],
      [enemy, 'flag', 1],
    ])
    const piece = game.board[current]!
    const records = [
      record(1, 0, piece.id, piece.type, homeNodeId(0, 5, 2), visited),
      record(2, 1, 'enemy-1', 'platoonCommander', homeNodeId(1, 3, 2), homeNodeId(1, 4, 2)),
      record(3, 0, piece.id, piece.type, visited, current),
      record(4, 1, 'enemy-1', 'platoonCommander', homeNodeId(1, 4, 2), homeNodeId(1, 5, 2)),
    ]
    const belief = buildBelief(game, 0, 'open')
    const revisitMove = { from: current, to: visited }
    expect(repetitionPenalty(game, 0, revisitMove, belief, records)).toBeLessThanOrEqual(-6)

    game.board[visited] = { id: 'enemy-target', type: 'platoonCommander', owner: 1 }
    expect(repetitionPenalty(game, 0, revisitMove, buildBelief(game, 0, 'open'), records)).toBe(0)
  })

  it('同一枚棋子连续空走时原地横移会累加惩罚，持续向敌方军旗推进则不罚', () => {
    const enemyFlag = homeNodeId(1, 0, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 4, 2), 'regimentCommander', 0],
      [enemyFlag, 'flag', 1],
    ])
    const legal = getAllLegalMoves(game, 0)
    const advances = legal.find(
      (move) =>
        move.from === homeNodeId(0, 4, 2) &&
        distanceToFlag(enemyFlag, move.to) < distanceToFlag(enemyFlag, move.from),
    )
    expect(advances).toBeDefined()
    if (!advances) return
    const piece = game.board[advances.from]!
    const priorFrom = homeNodeId(0, 5, 0) === advances.to ? homeNodeId(0, 5, 4) : homeNodeId(0, 5, 0)
    const records = [
      record(1, 0, piece.id, piece.type, priorFrom, advances.from),
      record(2, 1, 'enemy-1', 'platoonCommander', homeNodeId(1, 3, 2), homeNodeId(1, 4, 2)),
    ]
    const belief = buildBelief(game, 0, 'open')
    expect(repetitionPenalty(game, 0, advances, belief, records)).toBe(0)

    const sideways = { from: advances.from, to: homeNodeId(0, 4, 1) }
    expect(Number.isFinite(distanceToFlag(enemyFlag, sideways.to))).toBe(true)
    expect(game.board[sideways.to]).toBeFalsy()
    expect(repetitionPenalty(game, 0, sideways, belief, records)).toBeLessThan(0)
  })

  it('连续无吃子达到僵持阈值后，进攻目标推进权重提高到最多 2 倍', () => {
    const enemyFlag = homeNodeId(1, 0, 1)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 4, 2), 'regimentCommander', 0],
      [enemyFlag, 'flag', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const move = getAllLegalMoves(game, 0).find(
      (item) =>
        item.from === homeNodeId(0, 4, 2) &&
        distanceToFlag(enemyFlag, item.to) < distanceToFlag(enemyFlag, item.from),
    )
    expect(move).toBeDefined()
    if (!move) return
    const base = offenseObjectiveBonus(game, 0, move, belief)
    game.noCaptureMoves = 36
    const pressured = offenseObjectiveBonus(game, 0, move, belief)
    expect(base).toBeGreaterThan(0)
    expect(pressured).toBeGreaterThan(base)
    expect(pressured).toBeLessThanOrEqual(6)
  })

  it('主攻子连续向同一军旗推进会获得连续性奖励，原路折返不奖励', () => {
    const enemyFlag = homeNodeId(1, 0, 1)
    const current = homeNodeId(0, 4, 2)
    const previous = homeNodeId(0, 4, 1)
    const next = homeNodeId(0, 4, 3)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [current, 'regimentCommander', 0],
      [enemyFlag, 'flag', 1],
    ])
    const piece = game.board[current]!
    const belief = buildBelief(game, 0, 'open')
    const advanceRecord = record(1, 0, piece.id, piece.type, previous, current)
    const advanceMove = { from: current, to: next }
    const base = offenseObjectiveBonus(game, 0, advanceMove, belief)
    const continued = offenseObjectiveBonus(game, 0, advanceMove, belief, [advanceRecord])
    expect(continued).toBeGreaterThan(base)

    const reversalMove = { from: current, to: previous }
    expect(
      offenseObjectiveBonus(game, 0, reversalMove, belief, [advanceRecord]),
    ).toBeLessThanOrEqual(offenseObjectiveBonus(game, 0, reversalMove, belief))

    const otherRecord = record(
      2,
      0,
      'other-piece',
      'platoonCommander',
      homeNodeId(0, 5, 0),
      homeNodeId(0, 5, 1),
    )
    expect(
      offenseObjectiveBonus(game, 0, advanceMove, belief, [advanceRecord, otherRecord]),
    ).toBeCloseTo(base, 9)
  })

  it('启发式 / 浅层搜索 / MCTS 都会延续同一主攻子的推进路线', () => {
    const actorNode = homeNodeId(0, 4, 2)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [actorNode, 'regimentCommander', 0],
      [homeNodeId(0, 3, 0), 'companyCommander', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(2, 0, 1), 'flag', 2],
      [homeNodeId(3, 0, 1), 'flag', 3],
    ])
    game.turn = 0
    game.moveCount = 30
    const actor = game.board[actorNode]!
    const records = [
      record(1, 0, actor.id, actor.type, homeNodeId(0, 4, 1), actorNode),
      record(
        2,
        1,
        'dummy-enemy',
        'platoonCommander',
        homeNodeId(1, 5, 0),
        homeNodeId(1, 5, 1),
      ),
    ]
    const base = {
      rng: mulberry32(1),
      records,
      layoutPrior: 'general' as const,
      tuning: { endgameSearchMaxPieces: 0 },
    }
    const expected = { from: actorNode, to: homeNodeId(0, 4, 3) }
    expect(
      chooseAiMove(game, 0, 'open', { ...base, difficulty: 'heuristic' }),
    ).toEqual(expected)
    expect(
      chooseAiMove(game, 0, 'open', { ...base, difficulty: 'search' }),
    ).toEqual(expected)
    expect(
      chooseAiMove(game, 0, 'open', {
        ...base,
        difficulty: 'mcts',
        timeBudgetMs: Number.POSITIVE_INFINITY,
        tuning: {
          endgameSearchMaxPieces: 0,
          mctsMaxIterations: 120,
          mctsWorlds: 4,
          mctsEndgameWorlds: 4,
          mctsDepth: 4,
          mctsEndgameDepth: 4,
        },
      }),
    ).toEqual(expected)
  })

  it('开局库的同子连走规则读取本座位历史，而不是只看全场最近一步', () => {
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [homeNodeId(0, 4, 2), 'companyCommander', 0],
      [homeNodeId(1, 0, 1), 'flag', 1],
    ])
    const move = getAllLegalMoves(game, 0).find((item) => item.from === homeNodeId(0, 4, 2))
    expect(move).toBeDefined()
    if (!move) return
    const piece = game.board[move.from]!
    const repeatRule = OPENING_RULES.find((rule) => rule.id === 'repeatMove')
    expect(repeatRule).toBeDefined()
    const context = buildOpeningContext(game, 0, move, [
      record(1, 0, piece.id, piece.type, homeNodeId(0, 3, 2), move.from),
      record(2, 1, 'enemy-1', 'platoonCommander', homeNodeId(1, 3, 2), homeNodeId(1, 4, 2)),
    ])
    expect(context?.repeatedPiece).toBe(true)
    expect(context && repeatRule ? repeatRule.bonus(context) : 0).toBeLessThan(0)
  })

  it('启发式 / 浅层搜索 / MCTS 在有其他合法着法时都不会选择刚走过的原路折返', () => {
    const entries: Array<[string, PieceType, Seat]> = []
    for (const seat of [0, 1, 2, 3] as Seat[]) {
      entries.push(
        [homeNodeId(seat, 0, 1), 'flag', seat],
        [homeNodeId(seat, 1, 1), 'mine', seat],
        [homeNodeId(seat, 2, 2), 'bomb', seat],
        [homeNodeId(seat, 3, 1), 'platoonCommander', seat],
        [homeNodeId(seat, 3, 3), 'companyCommander', seat],
      )
    }
    const actorNode = homeNodeId(2, 4, 1)
    entries.push([actorNode, 'companyCommander', 2])
    const game = stateWith(entries)
    game.turn = 2
    game.moveCount = 30
    const actor = game.board[actorNode]!
    const legal = getAllLegalMoves(game, 2)
    const candidate = legal.find((move) => move.from === actorNode && !game.board[move.to])
    expect(candidate).toBeDefined()
    if (!candidate) return
    const priorOwn = record(1, 2, actor.id, actor.type, candidate.to, actorNode)
    const dummy = (index: number, seat: Seat) =>
      record(index, seat, `dummy-${seat}`, 'platoonCommander', homeNodeId(seat, 5, 0), homeNodeId(seat, 5, 1))
    const records = [priorOwn, dummy(2, 3), dummy(3, 0), dummy(4, 1)]
    game.record = records[3]
    game.lastMove = { from: records[3].from, to: records[3].to }
    const base = {
      rng: mulberry32(1),
      records,
      layoutPrior: 'general' as const,
      tuning: { endgameSearchMaxPieces: 0 },
    }
    const heuristic = chooseAiMove(game, 2, 'open', { ...base, difficulty: 'heuristic' })
    const shallow = chooseAiMove(game, 2, 'open', { ...base, difficulty: 'search' })
    const mcts = chooseAiMove(game, 2, 'open', {
      ...base,
      difficulty: 'mcts',
      timeBudgetMs: Number.POSITIVE_INFINITY,
      tuning: {
        endgameSearchMaxPieces: 0,
        mctsMaxIterations: 120,
        mctsWorlds: 4,
        mctsEndgameWorlds: 4,
        mctsDepth: 4,
        mctsEndgameDepth: 4,
      },
    })
    for (const move of [heuristic, shallow, mcts]) {
      expect(move).not.toBeNull()
      expect(move?.from === candidate.from && move?.to === candidate.to).toBe(false)
    }
  })

  it('站上空大本营的棋子不能再移动，其他棋子继续向另一军旗候选位推进已有加分', () => {
    const stuckHq = homeNodeId(0, 0, 1)
    const enemyFlag = homeNodeId(0, 0, 3)
    const otherAttacker = homeNodeId(0, 2, 2)
    const game = stateWith([
      [enemyFlag, 'flag', 0],
      [homeNodeId(0, 3, 4), 'platoonCommander', 0],
      [stuckHq, 'companyCommander', 1],
      [otherAttacker, 'regimentCommander', 1],
      [homeNodeId(1, 0, 1), 'flag', 1],
      [homeNodeId(2, 0, 1), 'flag', 2],
      [homeNodeId(3, 0, 1), 'flag', 3],
    ])
    // 大本营中的棋子按规则不能移动；所谓“站上空 HQ 后换位”不可能由同一枚棋子完成
    const allMoves = getAllLegalMoves(game, 1)
    expect(allMoves.some((move) => move.from === stuckHq)).toBe(false)

    const belief = buildBelief(game, 1, 'open')
    const advances = allMoves
      .filter((move) => move.from === otherAttacker)
      .map((move) => ({
        move,
        bonus: offenseObjectiveBonus(game, 1, move, belief),
        closer: distanceToFlag(enemyFlag, move.to) < distanceToFlag(enemyFlag, move.from),
      }))
      .filter((item) => item.closer)
    expect(advances.length).toBeGreaterThan(0)
    // 另一枚棋子已经能继续向剩下的军旗候选位推进并获得进攻加分
    expect(Math.max(...advances.map((item) => item.bonus))).toBeGreaterThan(0)
  })
})