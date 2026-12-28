import { describe, expect, it } from 'vitest'
import { createAiGameLayouts, createAiLayout, replaceAiSeats, FORMATION_IDS, FORMATION_TRAITS } from '../aiLayout'
import { homeNodeId, hqNodeIds, nodesById } from '../board'
import { createRandomLayouts, mulberry32, validateLayout } from '../setup'
import type { Seat } from '../types'

const findPieceNode = (layout: Record<string, string>, type: string): string | undefined =>
  Object.entries(layout).find(([, pieceType]) => pieceType === type)?.[0]

const relativeKey = (nodeId: string): string => {
  const node = nodesById[nodeId]
  return `${node.r}-${node.c}`
}

const INTERIOR_ENGINEER_CELLS = new Set(['2-2', '3-1', '3-3', '4-2'])
// 第一排只有第 2、4 号公路位允许放工兵，中间和两边不放
const FRONT_ENGINEER_CELLS = new Set(['5-1', '5-3'])
const SAFE_ENGINEER_CELLS = new Set([
  ...INTERIOR_ENGINEER_CELLS,
  ...FRONT_ENGINEER_CELLS,
])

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
      expect(mines.every((nodeId) => nodesById[nodeId].r === 1)).toBe(true)
      expect(
        mines.some((nodeId) => {
          const column = nodesById[nodeId].c
          return column === 0 || column === 4
        }),
      ).toBe(true)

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

  it('本地开局四家都使用规则阵型，玩家座位同样从 AI 阵型池随机', () => {
    const rng = mulberry32(99)
    const layouts = createAiGameLayouts(rng)
    for (const seat of [0, 1, 2, 3] as Seat[]) {
      expect(validateLayout(seat, layouts[seat])).toEqual([])
    }
    // 玩家座位与单独调用 createAiLayout 的结果一致，不再是纯随机散阵
    expect(layouts[0]).toEqual(createAiLayout(0, mulberry32(99)))
    const playerMines = Object.entries(layouts[0])
      .filter(([, type]) => type === 'mine')
      .map(([nodeId]) => nodesById[nodeId].r)
    expect(playerMines).toEqual([1, 1, 1])
    const playerHq = hqNodeIds
      .filter((nodeId) => nodesById[nodeId].seat === 0)
      .map((nodeId) => layouts[0][nodeId])
    expect(playerHq.filter((type) => type === 'platoonCommander')).toHaveLength(1)
  })

  it('十二套阵型倾向均合法，地雷 / 师长炸弹配合 / 工兵落点符合规则', () => {
    expect(FORMATION_IDS).toHaveLength(12)
    expect(new Set(FORMATION_IDS).size).toBe(12)
    for (const formation of FORMATION_IDS) {
      for (const seat of [0, 1, 2, 3] as Seat[]) {
        for (let seed = 0; seed < 6; seed += 1) {
          const layout = createAiLayout(seat, mulberry32(seed * 29 + seat + 5), formation)
          expect(validateLayout(seat, layout)).toEqual([])

          const flagNode = findPieceNode(layout, 'flag')
          expect(flagNode).toBeTruthy()
          if (!flagNode) continue

          const mineNodes = Object.entries(layout)
            .filter(([, type]) => type === 'mine')
            .map(([nodeId]) => nodeId)
          expect(mineNodes).toHaveLength(3)
          expect(mineNodes.every((nodeId) => nodesById[nodeId].r === 1)).toBe(true)
          // 两个角落至少有一个固定放雷；另一颗角落雷由剩余位置随机决定
          expect(
            mineNodes.filter((nodeId) => {
              const node = nodesById[nodeId]
              return node.c === 0 || node.c === 4
            }).length,
          ).toBeGreaterThanOrEqual(1)

          const bombNodes = Object.entries(layout)
            .filter(([, type]) => type === 'bomb')
            .map(([nodeId]) => nodeId)
          expect(bombNodes).toHaveLength(2)
          expect(bombNodes.every((nodeId) => nodesById[nodeId].r <= 4)).toBe(true)
          // 至少保留一组“师长身后带炸弹”的固定配合
          expect(
            bombNodes.some(
              (bombNode) =>
                layout[homeNodeId(seat, nodesById[bombNode].r + 1, nodesById[bombNode].c)] ===
                'divisionCommander',
            ),
          ).toBe(true)

          const engineerNodes = Object.entries(layout)
            .filter(([, type]) => type === 'engineer')
            .map(([nodeId]) => nodeId)
          expect(engineerNodes).toHaveLength(3)
          expect(
            engineerNodes.every((nodeId) => SAFE_ENGINEER_CELLS.has(relativeKey(nodeId))),
          ).toBe(true)
          expect(
            engineerNodes.filter((nodeId) => FRONT_ENGINEER_CELLS.has(relativeKey(nodeId))),
          ).toHaveLength(1)
          expect(
            engineerNodes.filter((nodeId) => INTERIOR_ENGINEER_CELLS.has(relativeKey(nodeId))),
          ).toHaveLength(2)

          // 司令 / 军长 / 师长尽量在前三排（第三至第五排）
          for (const type of ['commander', 'armyCommander'] as const) {
            const nodeId = findPieceNode(layout, type)
            expect(nodeId).toBeTruthy()
            if (!nodeId) continue
            const row = nodesById[nodeId].r
            expect(row).toBeGreaterThanOrEqual(3)
            expect(row).toBeLessThanOrEqual(5)
          }
          const divisionNodes = Object.entries(layout)
            .filter(([, type]) => type === 'divisionCommander')
            .map(([nodeId]) => nodeId)
          expect(divisionNodes).toHaveLength(2)
          expect(
            divisionNodes.every((nodeId) => {
              const row = nodesById[nodeId].r
              return row >= 3 && row <= 5
            }),
          ).toBe(true)

          const otherHq = hqNodeIds.find(
            (nodeId) => nodesById[nodeId].seat === seat && nodeId !== flagNode,
          )
          expect(layout[otherHq as string]).toBe('platoonCommander')
        }
      }
    }
  })

  it('关键棋子落点保持随机变化，避免每局完全固定', () => {
    for (const formation of FORMATION_IDS) {
      const commanders = new Set<string>()
      const armies = new Set<string>()
      const divisions = new Set<string>()
      const bombs = new Set<string>()
      const engineers = new Set<string>()
      for (let seed = 0; seed < 12; seed += 1) {
        const layout = createAiLayout(0, mulberry32(seed * 37 + 11), formation)
        for (const [nodeId, type] of Object.entries(layout)) {
          if (type === 'commander') commanders.add(relativeKey(nodeId))
          if (type === 'armyCommander') armies.add(relativeKey(nodeId))
          if (type === 'divisionCommander') divisions.add(relativeKey(nodeId))
          if (type === 'bomb') bombs.add(relativeKey(nodeId))
          if (type === 'engineer') engineers.add(relativeKey(nodeId))
        }
      }
      expect(commanders.size).toBeGreaterThan(1)
      expect(armies.size).toBeGreaterThan(1)
      expect(divisions.size).toBeGreaterThan(1)
      expect(bombs.size).toBeGreaterThan(1)
      expect(engineers.size).toBeGreaterThan(1)
    }
  })

  it('每套阵型都有特征标签，新阵型纳入阵型库', () => {
    expect(Object.keys(FORMATION_TRAITS).sort()).toEqual([...FORMATION_IDS].sort())
    for (const id of FORMATION_IDS) {
      expect(FORMATION_TRAITS[id].length).toBeGreaterThan(0)
    }
    expect(FORMATION_IDS).toEqual(
      expect.arrayContaining(['ironWedge', 'twinBastion', 'staggeredLine', 'ambush']),
    )
  })

  it('左右钩击阵型分别偏向对应侧翼', () => {
    const flankCount = (formation: 'leftHook' | 'rightHook', side: 'left' | 'right') => {
      let count = 0
      for (let seed = 0; seed < 24; seed += 1) {
        const layout = createAiLayout(0, mulberry32(seed * 41 + 3), formation)
        for (const [nodeId, type] of Object.entries(layout)) {
          if (
            type !== 'commander' &&
            type !== 'armyCommander' &&
            type !== 'divisionCommander'
          ) {
            continue
          }
          const column = nodesById[nodeId].c
          if (side === 'left' ? column < 2 : column > 2) count += 1
        }
      }
      return count
    }
    expect(flankCount('leftHook', 'left')).toBeGreaterThan(flankCount('leftHook', 'right'))
    expect(flankCount('rightHook', 'right')).toBeGreaterThan(flankCount('rightHook', 'left'))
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
