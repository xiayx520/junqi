import { describe, expect, it } from 'vitest'
import { buildBelief } from '../aiBelief'
import { ENDGAME_KNOWLEDGE_RULES, endgameKnowledgeBonus } from '../aiEndgameBook'
import { homeNodeId, nodesById, railNodeIds, roadAdjacency } from '../board'
import { createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>) => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

const findOwnNormalNode = (seat: Seat, predicate: (nodeId: string) => boolean): string => {
  const nodeId = Object.keys(nodesById).find(
    (id) =>
      nodesById[id].seat === seat &&
      nodesById[id].kind === 'normal' &&
      predicate(id),
  )
  if (!nodeId) throw new Error('未找到可用的己方普通节点')
  return nodeId
}

describe('残局知识库', () => {
  it('规则表规则 id 唯一且包含拆雷 / 抢旗 / 护旗等条目', () => {
    const ids = ENDGAME_KNOWLEDGE_RULES.map((rule) => rule.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual(
      expect.arrayContaining([
        'engineerMineHunt',
        'lastEngineerPreserve',
        'flagApproach',
        'flagDefense',
        'flagGuardHold',
        'lastBombPreserve',
        'avoidMineSacrifice',
        'enemyPressure',
      ]),
    )
    expect(
      ENDGAME_KNOWLEDGE_RULES.every(
        (rule) => rule.phase === 'endgame' && rule.weight > 0 && rule.category.length > 0,
      ),
    ).toBe(true)
  })

  it('非残局阶段不产生残局知识加分', () => {
    const game = createGame(createRandomLayouts(mulberry32(7)))
    const move = getAllLegalMoves(game, game.turn)[0]
    const belief = buildBelief(game, game.turn, 'open')
    expect(endgameKnowledgeBonus(game, game.turn, move, belief)).toBe(0)
  })

  it('残局工兵攻击敌方地雷获得拆雷加分', () => {
    const engineerNode = homeNodeId(0, 5, 2)
    const mineNode = homeNodeId(1, 1, 2)
    const game = stateWith([
      [engineerNode, 'engineer', 0],
      [mineNode, 'mine', 1],
    ])
    const move = { from: engineerNode, to: mineNode }
    const belief = buildBelief(game, 0, 'open')
    const bonus = endgameKnowledgeBonus(game, 0, move, belief)
    expect(bonus).toBeGreaterThan(0)
  })

  it('残局工兵攻击高疑似炸弹时不再被拆雷规则劝退', () => {
    const engineerNode = homeNodeId(1, 3, 0)
    const bombNode = homeNodeId(1, 2, 0)
    const game = stateWith([
      [homeNodeId(0, 0, 1), 'flag', 0],
      [engineerNode, 'engineer', 0],
      [homeNodeId(1, 1, 3), 'mine', 0],
      [homeNodeId(1, 0, 2), 'mine', 0],
      [homeNodeId(1, 0, 4), 'mine', 0],
      [homeNodeId(1, 0, 3), 'flag', 1],
      [bombNode, 'bomb', 1],
    ])
    const belief = buildBelief(game, 0, 'dark')
    expect(
      endgameKnowledgeBonus(game, 0, { from: engineerNode, to: bombNode }, belief),
    ).toBeGreaterThan(0)
  })

  it('只剩最后一名工兵且敌方有地雷时，避免无谓离开铁路或行营', () => {
    const engineerNode = findOwnNormalNode(0, (id) => railNodeIds.has(id))
    const to = findOwnNormalNode(
      0,
      (id) => id !== engineerNode && !railNodeIds.has(id),
    )
    const game = stateWith([
      [engineerNode, 'engineer', 0],
      [homeNodeId(1, 0, 0), 'mine', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    const bonus = endgameKnowledgeBonus(game, 0, { from: engineerNode, to }, belief)
    expect(bonus).toBeLessThan(0)
  })

  it('残局敌方真实威胁己方军旗时，棋子守住军旗邻位获得护旗加分', () => {
    const flagNode = homeNodeId(0, 0, 1)
    const guardNode = homeNodeId(0, 0, 0)
    const engineerNode = homeNodeId(0, 3, 1)
    const enemyThreatNode = homeNodeId(0, 0, 2)
    expect(roadAdjacency[flagNode]).toContain(guardNode)
    expect(roadAdjacency[flagNode]).toContain(enemyThreatNode)
    const game = stateWith([
      [flagNode, 'flag', 0],
      [engineerNode, 'engineer', 0],
      [enemyThreatNode, 'platoonCommander', 1],
    ])
    const belief = buildBelief(game, 0, 'open')
    expect(
      endgameKnowledgeBonus(game, 0, { from: engineerNode, to: guardNode }, belief),
    ).toBeGreaterThan(0)
  })

  it('残局没有真实敌方威胁时不触发守旗加分', () => {
    const flagNode = homeNodeId(0, 0, 1)
    const guardNode = roadAdjacency[flagNode]?.[0]
    const engineerNode = findOwnNormalNode(
      0,
      (id) => id !== flagNode && id !== guardNode,
    )
    const game = stateWith([
      [flagNode, 'flag', 0],
      [engineerNode, 'engineer', 0],
    ])
    const belief = buildBelief(game, 0, 'open')
    expect(
      endgameKnowledgeBonus(game, 0, { from: engineerNode, to: guardNode as string }, belief),
    ).toBe(0)
  })
})
