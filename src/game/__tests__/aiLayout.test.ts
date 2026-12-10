import { describe, expect, it } from 'vitest'
import { createAiGameLayouts, createAiLayout, replaceAiSeats, FORMATION_IDS } from '../aiLayout'
import { homeNodeId, hqNodeIds, nodesById, railNodeIds, roadAdjacency } from '../board'
import { createRandomLayouts, mulberry32, validateLayout } from '../setup'
import type { Seat } from '../types'

const findPieceNode = (layout: Record<string, string>, type: string): string | undefined =>
  Object.entries(layout).find(([, pieceType]) => pieceType === type)?.[0]

describe('规则化 AI 布阵', () => {
  it('四家 AI 阵型合法，军旗/地雷/炸弹位置符合规则', () => {
    for (const seat of [0, 1, 2, 3] as Seat[]) {
      const layout = createAiLayout(seat, mulberry32(seat + 10))
      expect(validateLayout(seat, layout)).toEqual([])

      const flagNode = findPieceNode(layout, 'flag')
      expect(flagNode).toBeTruthy()
      if (!flagNode) continue
      expect(nodesById[flagNode].kind).toBe('hq')

      const mines = Object.entries(layout)
        .filter(([, type]) => type === 'mine')
        .map(([nodeId]) => nodeId)
      expect(mines).toHaveLength(3)
      expect(mines.some((nodeId) => roadAdjacency[flagNode].includes(nodeId))).toBe(true)

      const bombs = Object.entries(layout)
        .filter(([, type]) => type === 'bomb')
        .map(([nodeId]) => nodeId)
      expect(bombs).toHaveLength(2)
      expect(bombs.every((nodeId) => nodesById[nodeId].r <= 4)).toBe(true)

      const commanderNode = findPieceNode(layout, 'commander')
      expect(commanderNode).toBeTruthy()
      if (commanderNode) expect(nodesById[commanderNode].kind).not.toBe('hq')

      // 两个大本营：一个是军旗，另一个只能是地雷或排长
      const hqTypes = hqNodeIds
        .filter((nodeId) => nodesById[nodeId].seat === seat)
        .map((nodeId) => layout[nodeId])
      expect(hqTypes).toHaveLength(2)
      expect(hqTypes.filter((type) => type === 'flag')).toHaveLength(1)
      const otherHqType = hqTypes.find((type) => type !== 'flag')
      expect(['mine', 'platoonCommander']).toContain(otherHqType)
      expect(hqTypes).not.toContain('bomb')
    }
  })

  it('单机开局中电脑三家使用规则阵型且全部合法', () => {
    const layouts = createAiGameLayouts(mulberry32(99))
    for (const seat of [0, 1, 2, 3] as Seat[]) {
      expect(validateLayout(seat, layouts[seat])).toEqual([])
    }
  })

  it('四套固定阵容骨架均合法，地雷 / 炸弹 / 工兵落点符合规则', () => {
    for (const formation of FORMATION_IDS) {
      for (const seat of [0, 1, 2, 3] as Seat[]) {
        for (let seed = 0; seed < 6; seed += 1) {
          const layout = createAiLayout(seat, mulberry32(seed * 29 + seat + 5), formation)
          expect(validateLayout(seat, layout)).toEqual([])

          const flagNode = findPieceNode(layout, 'flag')
          expect(flagNode).toBeTruthy()
          if (!flagNode) continue
          const flag = nodesById[flagNode]

          const mineNodes = Object.entries(layout)
            .filter(([, type]) => type === 'mine')
            .map(([nodeId]) => nodeId)
          expect(mineNodes).toHaveLength(3)
          expect(mineNodes.every((nodeId) => nodesById[nodeId].r === 1)).toBe(true)
          expect(
            mineNodes.filter((nodeId) => {
              const node = nodesById[nodeId]
              return node.c === 0 || node.c === 4
            }),
          ).toHaveLength(2)
          expect(mineNodes).toContain(homeNodeId(seat, 1, flag.c))

          const bombNodes = Object.entries(layout)
            .filter(([, type]) => type === 'bomb')
            .map(([nodeId]) => nodeId)
          expect(bombNodes).toHaveLength(2)
          expect(bombNodes.every((nodeId) => nodesById[nodeId].r <= 4)).toBe(true)
          // 至少有一颗炸弹与后方师长 / 军长形成固定配合
          expect(
            bombNodes.some((bombNode) => {
              const bomb = nodesById[bombNode]
              const anchor = layout[homeNodeId(seat, bomb.r + 1, bomb.c)]
              return anchor === 'divisionCommander' || anchor === 'armyCommander'
            }),
          ).toBe(true)

          const engineerNodes = Object.entries(layout)
            .filter(([, type]) => type === 'engineer')
            .map(([nodeId]) => nodeId)
          expect(engineerNodes).toHaveLength(3)
          expect(engineerNodes.every((nodeId) => railNodeIds.has(nodeId))).toBe(true)

          const commanderNode = findPieceNode(layout, 'commander')
          expect(commanderNode).toBeTruthy()
          if (commanderNode) expect(nodesById[commanderNode].r).toBeLessThan(5)

          const otherHq = hqNodeIds.find(
            (nodeId) => nodesById[nodeId].seat === seat && nodeId !== flagNode,
          )
          expect(layout[otherHq as string]).toBe('platoonCommander')

          if (formation === 'ironGuard') {
            expect(layout[homeNodeId(seat, 1, 2)]).toBe('bomb')
            expect(layout[homeNodeId(seat, 2, 2)]).toBe('commander')
          }
          if (formation === 'flankRush') {
            expect(layout[homeNodeId(seat, 3, 0)]).toBe('bomb')
            expect(layout[homeNodeId(seat, 4, 0)]).toBe('divisionCommander')
            expect(layout[homeNodeId(seat, 1, 2)]).toBe('commander')
          }
        }
      }
    }
  })

  it('切换 AI 模式时保留玩家阵型，只替换电脑三家', () => {
    const layouts = createRandomLayouts(mulberry32(31))
    const next = replaceAiSeats(layouts, mulberry32(32))
    expect(next[0]).toEqual(layouts[0])
    for (const seat of [1, 2, 3] as Seat[]) {
      expect(validateLayout(seat, next[seat])).toEqual([])
      const hqTypes = hqNodeIds
        .filter((nodeId) => nodesById[nodeId].seat === seat)
        .map((nodeId) => next[seat][nodeId])
      expect(hqTypes.filter((type) => type === 'flag')).toHaveLength(1)
      expect(['mine', 'platoonCommander']).toContain(
        hqTypes.find((type) => type !== 'flag'),
      )
    }
  })
})
