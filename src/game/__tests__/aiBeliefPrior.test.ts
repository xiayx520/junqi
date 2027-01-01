import { describe, expect, it } from 'vitest'
import {
  buildBelief,
  sampleBoardFromBelief,
  sampleDistinctBoards,
  type BeliefModel,
} from '../aiBelief'
import { createAiLayout } from '../aiLayout'
import { playSelfPlayGame } from '../aiSelfPlay'
import { homeNodeId, nodesById } from '../board'
import { createGame } from '../engine'
import { PIECE_DEFS, PIECE_ORDER } from '../pieces'
import { createRandomLayout, createRandomLayouts, mulberry32 } from '../setup'
import type { Board, Layout, MoveRecord, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const fullHiddenGame = (seed = 42) => {
  const layouts = emptyLayouts()
  layouts[1] = createAiLayout(1, mulberry32(seed))
  return { game: createGame(layouts), layout: layouts[1] }
}

const hiddenKeyOf = (belief: BeliefModel, board: Board): string => {
  const parts: string[] = []
  belief.hidden.forEach((nodeIds, owner) => {
    for (const nodeId of [...nodeIds].sort()) {
      parts.push(`${owner}:${nodeId}:${board[nodeId]?.type ?? '-'}`)
    }
  })
  return parts.join('|')
}

describe('暗子布局先验与战报推断（第三批）', () => {
  it('单机 AI 布局先验按 createAiLayout 分布赋权，明显强于通用先验', () => {
    const { game } = fullHiddenGame(42)
    const ai = buildBelief(game, 0, 'dark', [], undefined, { layoutPrior: 'ai' })
    const general = buildBelief(game, 0, 'dark', [], undefined, { layoutPrior: 'general' })
    const aiSeat = ai.seats.get(1)
    const generalSeat = general.seats.get(1)
    expect(aiSeat).toBeDefined()
    expect(generalSeat).toBeDefined()
    if (!aiSeat || !generalSeat) return

    const weight = (beliefSeat: typeof aiSeat, nodeId: string, type: PieceType) =>
      beliefSeat.weights.get(nodeId)?.[type] ?? 0

    // 军旗仍只在大本营，两座大本营先验均等
    expect(aiSeat.flagNodes).toHaveLength(2)
    const hqs = [homeNodeId(1, 0, 1), homeNodeId(1, 0, 3)]
    expect(weight(aiSeat, hqs[0], 'flag')).toBe(weight(aiSeat, hqs[1], 'flag'))

    // 地雷固定在倒数第二排（r=1），最后排（r=0）权重极低
    expect(weight(aiSeat, homeNodeId(1, 1, 2), 'mine')).toBeGreaterThan(
      weight(aiSeat, homeNodeId(1, 0, 1), 'mine') * 20,
    )

    // 工兵集中在第一排 2/4 号公路位与四个行营内部公路格
    expect(weight(aiSeat, homeNodeId(1, 3, 1), 'engineer')).toBeGreaterThan(
      weight(aiSeat, homeNodeId(1, 1, 2), 'engineer') * 50,
    )

    // 炸弹偏向第 3～5 排，且正前方是普通兵站时权重更高
    expect(weight(aiSeat, homeNodeId(1, 3, 0), 'bomb')).toBeGreaterThan(
      weight(aiSeat, homeNodeId(1, 0, 1), 'bomb') * 10,
    )
    expect(weight(aiSeat, homeNodeId(1, 3, 0), 'bomb')).toBeGreaterThan(
      weight(aiSeat, homeNodeId(1, 3, 1), 'bomb'),
    )

    // 大子在前三排；另一个大本营固定排长
    expect(weight(aiSeat, homeNodeId(1, 4, 2), 'commander')).toBeGreaterThan(
      weight(aiSeat, homeNodeId(1, 1, 2), 'commander') * 20,
    )
    expect(weight(aiSeat, homeNodeId(1, 0, 1), 'platoonCommander')).toBeGreaterThan(
      weight(aiSeat, homeNodeId(1, 2, 0), 'platoonCommander') * 3,
    )

    // 强先验的权重分化明显大于通用先验
    const ratio = (beliefSeat: typeof aiSeat) =>
      weight(beliefSeat, homeNodeId(1, 1, 2), 'mine') /
      Math.max(0.001, weight(beliefSeat, homeNodeId(1, 0, 1), 'mine'))
    expect(ratio(aiSeat)).toBeGreaterThan(ratio(generalSeat) * 5)
  })

  it('全局边际概率满足单格归一与同座位棋种数量约束，后排地雷不再被高估为必然', () => {
    const { game } = fullHiddenGame(42)
    const belief = buildBelief(game, 0, 'dark', [], undefined, { layoutPrior: 'ai' })
    const seatBelief = belief.seats.get(1)
    expect(seatBelief).toBeDefined()
    if (!seatBelief) return

    let totalProbabilitySum = 0
    for (const nodeId of seatBelief.nodes) {
      const probs = seatBelief.probabilities.get(nodeId)
      expect(probs).toBeDefined()
      if (!probs) continue
      let sum = 0
      for (const type of PIECE_ORDER) sum += probs[type] ?? 0
      expect(sum).toBeCloseTo(1, 4)
      totalProbabilitySum += sum
    }
    expect(totalProbabilitySum).toBeCloseTo(seatBelief.nodes.length, 3)

    // 各棋种边际概率之和＝该棋种剩余期望数量（全局约束）
    for (const type of PIECE_ORDER) {
      let columnSum = 0
      for (const nodeId of seatBelief.nodes) {
        columnSum += seatBelief.probabilities.get(nodeId)?.[type] ?? 0
      }
      expect(columnSum).toBeCloseTo(seatBelief.counts[type] ?? 0, 2)
    }

    // 地雷只可能在后排，3 枚地雷分摊到 5 个后排格，单格概率应明显低于旧版独立归一化的 ~0.9
    const row1Nodes = seatBelief.nodes.filter((nodeId) => nodesById[nodeId].r === 1)
    expect(row1Nodes.length).toBeGreaterThanOrEqual(3)
    let mineSum = 0
    for (const nodeId of row1Nodes) {
      const mineProb = seatBelief.probabilities.get(nodeId)?.mine ?? 0
      expect(mineProb).toBeGreaterThan(0.2)
      expect(mineProb).toBeLessThan(0.85)
      mineSum += mineProb
    }
    // 低权重后排大本营仍保留极小概率，但绝大多数地雷概率集中在倒数第二排
    expect(mineSum).toBeGreaterThan((seatBelief.counts.mine ?? 0) * 0.9)
    expect(mineSum).toBeLessThanOrEqual((seatBelief.counts.mine ?? 0) + 0.01)

    // 两枚炸弹的边际概率也受总量约束，不会在多格同时接近必然
    let bombSum = 0
    for (const nodeId of seatBelief.nodes) {
      const bombProb = seatBelief.probabilities.get(nodeId)?.bomb ?? 0
      expect(bombProb).toBeLessThan(0.75)
      bombSum += bombProb
    }
    expect(bombSum).toBeCloseTo(seatBelief.counts.bomb ?? 0, 2)
  })

  it('强布局先验只作用于规则化 AI 阵型的座位，不套用到真人随机座位', () => {
    const layouts = emptyLayouts()
    layouts[0] = createRandomLayout(0, mulberry32(9))
    layouts[1] = createAiLayout(1, mulberry32(11))
    const game = createGame(layouts)
    const belief = buildBelief(game, 2, 'dark', [], undefined, {
      layoutPrior: 'ai',
      layoutPriorSeats: [1],
    })
    const humanSeat = belief.seats.get(0)
    const aiSeat = belief.seats.get(1)
    expect(humanSeat).toBeDefined()
    expect(aiSeat).toBeDefined()
    if (!humanSeat || !aiSeat) return
    const mineRatio = (seatBelief: typeof humanSeat, owner: Seat) =>
      (seatBelief.weights.get(homeNodeId(owner, 1, 2))?.mine ?? 0) /
      Math.max(0.001, seatBelief.weights.get(homeNodeId(owner, 0, 1))?.mine ?? 0)
    expect(mineRatio(humanSeat, 0)).toBeLessThan(5)
    expect(mineRatio(aiSeat, 1)).toBeGreaterThan(20)
  })

  it('AI 布局先验下的抽样统计符合规则化阵型特征，且不改变棋种总数', () => {
    const { game } = fullHiddenGame(7)
    const belief = buildBelief(game, 0, 'dark', [], undefined, { layoutPrior: 'ai' })
    const seatBelief = belief.seats.get(1)
    expect(seatBelief).toBeDefined()
    if (!seatBelief) return
    const rng = mulberry32(2026)
    let mines = 0
    let minesOnPenultimateRow = 0
    let engineers = 0
    let engineersOnSafeNodes = 0
    let bombs = 0
    let bombsInRearRows = 0
    let bigs = 0
    let bigsInFrontRows = 0
    const aiEngineerSafe = new Set([
      '5-1',
      '5-3',
      '2-2',
      '3-1',
      '3-3',
      '4-2',
    ])
    const bigTypes = new Set<PieceType>([
      'commander',
      'armyCommander',
      'divisionCommander',
    ])
    const rounds = 60
    for (let round = 0; round < rounds; round += 1) {
      const board = sampleBoardFromBelief(game, belief, rng)
      const sampled: Partial<Record<PieceType, number>> = {}
      for (const nodeId of seatBelief.nodes) {
        const type = board[nodeId]?.type as PieceType | undefined
        expect(type).toBeTruthy()
        if (!type) continue
        sampled[type] = (sampled[type] ?? 0) + 1
        const node = nodesById[nodeId]
        if (type === 'mine') {
          mines += 1
          if (node.r === 1) minesOnPenultimateRow += 1
        }
        if (type === 'engineer') {
          engineers += 1
          if (aiEngineerSafe.has(`${node.r}-${node.c}`)) engineersOnSafeNodes += 1
        }
        if (type === 'bomb') {
          bombs += 1
          if (node.r >= 2 && node.r <= 4) bombsInRearRows += 1
        }
        if (bigTypes.has(type)) {
          bigs += 1
          if (node.r >= 3) bigsInFrontRows += 1
        }
      }
      for (const type of PIECE_ORDER) {
        expect(sampled[type] ?? 0).toBe(seatBelief.counts[type] ?? 0)
      }
    }
    expect(mines).toBeGreaterThan(0)
    expect(minesOnPenultimateRow / mines).toBeGreaterThan(0.95)
    expect(engineers).toBeGreaterThan(0)
    expect(engineersOnSafeNodes / engineers).toBeGreaterThan(0.8)
    expect(bombs).toBeGreaterThan(0)
    expect(bombsInRearRows / bombs).toBeGreaterThan(0.85)
    expect(bigs).toBeGreaterThan(0)
    expect(bigsInFrontRows / bigs).toBeGreaterThan(0.8)
  })

  it('双明模式下可确认的队友战报同样能推断敌方暗子范围', () => {
    const layouts = emptyLayouts()
    const hiddenDefenderNode = homeNodeId(1, 4, 2)
    layouts[1][hiddenDefenderNode] = 'commander'
    const game = createGame(layouts)
    const record: MoveRecord = {
      index: 1,
      seat: 2,
      from: homeNodeId(2, 4, 2),
      to: hiddenDefenderNode,
      pieceType: 'companyCommander',
      pieceId: 'teammate-piece',
      capturedType: null,
      capturedOwner: null,
      outcome: 'defenderWins',
      commanderDown: false,
    }
    const belief = buildBelief(game, 0, 'partner', [], [record])
    const allowed = belief.seats.get(1)?.allowed.get(hiddenDefenderNode) ?? []
    expect(allowed.length).toBeGreaterThan(0)
    expect(
      allowed.every(
        (type) =>
          type === 'mine' || PIECE_DEFS[type].rank > PIECE_DEFS.companyCommander.rank,
      ),
    ).toBe(true)
  })

  it('bothDie 炸弹判定会按候选棋种扣减阵亡暗子期望，消除 counts 稀释', () => {
    const full = createAiLayout(1, mulberry32(19))
    const deadNode = Object.keys(full).find((nodeId) => nodesById[nodeId].r === 3)!
    const remainingLayout = { ...full }
    delete remainingLayout[deadNode]
    const layouts = emptyLayouts()
    layouts[1] = remainingLayout
    const game = createGame(layouts)
    const record: MoveRecord = {
      index: 4,
      seat: 1,
      from: homeNodeId(1, 2, 0),
      to: homeNodeId(0, 3, 0),
      // 暗子真实棋种字段不应被读取，写成干扰值也能得到同样结果
      pieceType: 'flag',
      pieceId: 'dead-hidden-attacker',
      capturedType: 'companyCommander',
      capturedOwner: 0,
      outcome: 'bothDie',
      commanderDown: false,
    }
    const belief = buildBelief(game, 0, 'dark', [], [record])
    const seatBelief = belief.seats.get(1)
    expect(seatBelief).toBeDefined()
    if (!seatBelief) return
    const counts = seatBelief.counts
    const total = PIECE_ORDER.reduce((sum, type) => sum + (counts[type] ?? 0), 0)
    expect(total).toBeCloseTo(seatBelief.nodes.length, 5)
    // 与已知连长同归于尽的暗子只能是炸弹或同等级连长，按剩余数量 2:3 扣减期望
    expect(counts.bomb ?? 0).toBeCloseTo(2 - 2 / 5, 5)
    expect(counts.companyCommander ?? 0).toBeCloseTo(3 - 3 / 5, 5)
    expect(counts.commander ?? 0).toBe(1)
    expect(counts.mine ?? 0).toBe(3)
    expect(counts.flag ?? 0).toBe(1)
  })

  it('暗子防守方阵亡时按已知进攻方棋种扣减候选棋种期望', () => {
    const full = createAiLayout(1, mulberry32(23))
    const deadNode = Object.keys(full).find((nodeId) => nodesById[nodeId].r === 4)!
    const remainingLayout = { ...full }
    delete remainingLayout[deadNode]
    const layouts = emptyLayouts()
    layouts[1] = remainingLayout
    const game = createGame(layouts)
    const record: MoveRecord = {
      index: 5,
      seat: 0,
      from: homeNodeId(0, 4, 0),
      to: homeNodeId(1, 4, 0),
      pieceType: 'brigadeCommander',
      pieceId: 'own-brigade',
      // 被吃暗子的字段不可知，写成任意值也不应影响推断
      capturedType: 'flag',
      capturedOwner: 1,
      outcome: 'attackerWins',
      commanderDown: false,
    }
    const belief = buildBelief(game, 0, 'dark', [], [record])
    const seatBelief = belief.seats.get(1)
    expect(seatBelief).toBeDefined()
    if (!seatBelief) return
    const counts = seatBelief.counts
    const total = PIECE_ORDER.reduce((sum, type) => sum + (counts[type] ?? 0), 0)
    expect(total).toBeCloseTo(seatBelief.nodes.length, 5)
    // 旅长击败的防守方只能是低于旅长的普通棋种：工兵/排/连/营/团，共 13 枚
    const lowerCounts = 3 + 3 + 3 + 2 + 2
    const lowerRawTotal = lowerCounts
    expect(counts.engineer ?? 0).toBeCloseTo(3 - 3 / lowerRawTotal, 5)
    expect(counts.regimentCommander ?? 0).toBeCloseTo(2 - 2 / lowerRawTotal, 5)
    expect(counts.battalionCommander ?? 0).toBeCloseTo(2 - 2 / lowerRawTotal, 5)
    // 地雷、炸弹、军旗和高阶大子不应被该类推断扣减
    expect(counts.mine ?? 0).toBe(3)
    expect(counts.bomb ?? 0).toBe(2)
    expect(counts.flag ?? 0).toBe(1)
    expect(counts.commander ?? 0).toBe(1)
    expect(counts.armyCommander ?? 0).toBe(1)
    expect(counts.divisionCommander ?? 0).toBe(2)
  })

  it('存活隐藏军旗不因暗子 bothDie 阵亡推断被稀释，counts 与概率列和保持为 1', () => {
    const layouts = createRandomLayouts(mulberry32(77))
    const defenderNode = Object.entries(layouts[1]).find(([, type]) => type !== 'flag')![0]
    const attackerNode = Object.entries(layouts[2]).find(([, type]) => type === 'bomb')![0]
    const game = createGame(layouts)
    const deadDefender = game.board[defenderNode]!
    const deadAttacker = game.board[attackerNode]!
    game.board[defenderNode] = null
    game.board[attackerNode] = null
    const record: MoveRecord = {
      index: 1,
      seat: 2,
      from: attackerNode,
      to: defenderNode,
      pieceType: deadAttacker.type,
      pieceId: deadAttacker.id,
      capturedType: deadDefender.type,
      capturedOwner: 1,
      outcome: 'bothDie',
      commanderDown: false,
      flagDown: false,
    }
    const belief = buildBelief(game, 0, 'dark', [], [record], { layoutPrior: 'ai' })
    const seatBelief = belief.seats.get(1)!
    expect(
      Object.values(game.board).some((piece) => piece?.owner === 1 && piece.type === 'flag'),
    ).toBe(true)
    expect(seatBelief.counts.flag ?? 0).toBeCloseTo(1, 4)
    let flagProb = 0
    for (const nodeId of seatBelief.nodes) {
      flagProb += seatBelief.probabilities.get(nodeId)?.flag ?? 0
    }
    expect(flagProb).toBeCloseTo(1, 4)
  })

  it('走子行为软证据：长铁路机动提高工兵权重，非铁路/进出后排降低相应权重', () => {
    const movePiece = (
      toNode: string,
      fromNode: string,
      pieceType: PieceType = 'engineer',
    ): BeliefModel => {
      const layouts = emptyLayouts()
      layouts[1][toNode] = pieceType
      const game = createGame(layouts)
      const piece = game.board[toNode]
      expect(piece).not.toBeNull()
      const record: MoveRecord = {
        index: 1,
        seat: 1,
        from: fromNode,
        to: toNode,
        pieceType: 'engineer',
        pieceId: piece!.id,
        capturedType: null,
        capturedOwner: null,
        outcome: 'move',
        commanderDown: false,
      }
      return buildBelief(game, 0, 'dark', [], [record])
    }

    const railTo = homeNodeId(1, 4, 0)
    const railBelief = movePiece(railTo, homeNodeId(1, 1, 0), 'commander')
    const railEngineer = railBelief.seats.get(1)?.weights.get(railTo)?.engineer ?? 0
    const roadBelief = movePiece(railTo, homeNodeId(1, 3, 1), 'commander')
    const roadEngineer = roadBelief.seats.get(1)?.weights.get(railTo)?.engineer ?? 0
    expect(railEngineer).toBeGreaterThan(roadEngineer)

    const frontTo = homeNodeId(1, 3, 0)
    const frontBelief = movePiece(frontTo, homeNodeId(1, 4, 0), 'commander')
    const frontCommander = frontBelief.seats.get(1)?.weights.get(frontTo)?.commander ?? 0
    const backTo = homeNodeId(1, 1, 2)
    const backBelief = movePiece(backTo, homeNodeId(1, 0, 1), 'commander')
    const backCommander = backBelief.seats.get(1)?.weights.get(backTo)?.commander ?? 0
    expect(frontCommander).toBeGreaterThan(backCommander)
  })

  it('暗子真实棋种替换不会改变信念计数、允许棋种与权重（无信息泄漏）', () => {
    const { game: gameA, layout: layoutA } = fullHiddenGame(31)
    const layoutB = { ...layoutA }
    const entries = Object.entries(layoutB)
    const swappedA = entries.find(([, type]) => type === 'commander')!
    const swappedB = entries.find(([, type]) => type === 'engineer')!
    layoutB[swappedA[0]] = 'engineer'
    layoutB[swappedB[0]] = 'commander'
    const layoutsB = emptyLayouts()
    layoutsB[1] = layoutB
    const gameB = createGame(layoutsB)
    const beliefA = buildBelief(gameA, 0, 'dark', [], undefined, { layoutPrior: 'ai' })
    const beliefB = buildBelief(gameB, 0, 'dark', [], undefined, { layoutPrior: 'ai' })
    const summarize = (belief: BeliefModel) => {
      const seat = belief.seats.get(1)
      return seat
        ? {
            nodes: seat.nodes,
            counts: seat.counts,
            allowed: [...seat.allowed.entries()],
            weights: [...seat.weights.entries()],
            flagNodes: seat.flagNodes,
          }
        : null
    }
    expect(summarize(beliefA)).toEqual(summarize(beliefB))
  })

  it('有限世界抽样去重优先返回不同暗子局面，可能世界不足时安全回退', () => {
    const { game } = fullHiddenGame(18)
    const belief = buildBelief(game, 0, 'dark', [], undefined, { layoutPrior: 'ai' })
    const rng = mulberry32(77)
    const distinct = sampleDistinctBoards(
      () => sampleBoardFromBelief(game, belief, rng),
      6,
      belief,
    )
    expect(distinct).toHaveLength(6)
    expect(new Set(distinct.map((board) => hiddenKeyOf(belief, board))).size).toBe(6)

    const boardA = sampleBoardFromBelief(game, belief, mulberry32(1))
    const boardB: Board = { ...boardA }
    const firstHidden = (belief.hidden.get(1) ?? [])[0]
    if (firstHidden) {
      const original = boardA[firstHidden]
      boardB[firstHidden] = original
        ? { ...original, type: original.type === 'commander' ? 'engineer' : 'commander' }
        : original
    }
    let index = 0
    const fallback = sampleDistinctBoards(
      () => (index++ % 2 === 0 ? boardA : boardB),
      4,
      belief,
    )
    expect(fallback).toHaveLength(4)
    expect(new Set(fallback.map((board) => hiddenKeyOf(belief, board))).size).toBe(2)
  })

  it('启用单机 AI 布局先验的自对弈冒烟正常完成', () => {
    const result = playSelfPlayGame({
      seed: 11,
      difficulty: 'heuristic',
      visibility: 'dark',
      maxMoves: 12,
      timeBudgetMs: 200,
      layoutPrior: 'ai',
    })
    expect(result.moves).toBeGreaterThan(0)
    expect(result.moves).toBeLessThanOrEqual(12)
    expect(result.activation.heuristicMoves).toBe(result.moves)
  })
})