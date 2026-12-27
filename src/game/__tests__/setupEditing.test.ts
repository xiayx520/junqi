import { describe, expect, it } from 'vitest'
import { homeNodeId, nodesById } from '../board'
import { createRandomLayout, evaluateLayoutRisks, swapLayoutPieces } from '../setup'
import type { RelativeLayout } from '../setup'
import {
  emptySetupHistory,
  layoutsEqual,
  pushSetupHistory,
  redoSetupHistory,
  SETUP_HISTORY_LIMIT,
  undoSetupHistory,
} from '../setupEditing'
import type { Layout, PieceType } from '../types'

const nodeOfType = (layout: Layout, type: PieceType): string =>
  Object.entries(layout).find(([, value]) => value === type)?.[0] ?? ''

const swappedLayout = (): { initial: Layout; next: Layout; a: string; b: string } => {
  const initial = createRandomLayout(0)
  const a = nodeOfType(initial, 'flag')
  const b = Object.entries(initial).find(([id, type]) => id !== a && type !== 'flag')?.[0] ?? ''
  return { initial, next: swapLayoutPieces(initial, a, b), a, b }
}

const baseRelativeLayout = (fill: PieceType = 'regimentCommander'): RelativeLayout => {
  const cells: RelativeLayout = {}
  for (const node of Object.values(nodesById)) {
    if (node.seat !== 0 || node.kind === 'camp') continue
    const local = node.id.replace(/^h0-/, '')
    cells[local] = fill
  }
  return cells
}

describe('布阵撤销 / 重做历史', () => {
  it('支持撤销、重做，新操作会清空重做栈', () => {
    const { initial, next } = swappedLayout()
    const history = pushSetupHistory(emptySetupHistory(), initial, next)
    expect(history.past).toHaveLength(1)
    expect(history.future).toHaveLength(0)

    const undone = undoSetupHistory(history, next)
    expect(undone).not.toBeNull()
    expect(layoutsEqual(undone!.layout, initial)).toBe(true)
    expect(undone!.history.past).toHaveLength(0)
    expect(undone!.history.future).toHaveLength(1)

    const redone = redoSetupHistory(undone!.history, undone!.layout)
    expect(redone).not.toBeNull()
    expect(layoutsEqual(redone!.layout, next)).toBe(true)
    expect(redone!.history.past).toHaveLength(1)
    expect(redone!.history.future).toHaveLength(0)

    const afterUndo = undoSetupHistory(history, next)!
    const branch = swapLayoutPieces(afterUndo.layout, a0(afterUndo.layout), b0(afterUndo.layout))
    const branched = pushSetupHistory(afterUndo.history, afterUndo.layout, branch)
    expect(branched.future).toHaveLength(0)
    expect(branched.past).toHaveLength(1)
  })

  it('与当前阵型相同的写入不产生历史', () => {
    const { initial } = swappedLayout()
    const history = pushSetupHistory(emptySetupHistory(), initial, { ...initial })
    expect(history).toEqual(emptySetupHistory())
    expect(undoSetupHistory(emptySetupHistory(), initial)).toBeNull()
    expect(redoSetupHistory(emptySetupHistory(), initial)).toBeNull()
  })

  it('历史最多保留 40 步，超出后最早快照被舍弃', () => {
    let current = createRandomLayout(0)
    const a = nodeOfType(current, 'flag')
    const b = Object.entries(current).find(([id, type]) => id !== a && type !== 'flag')?.[0] ?? ''
    let history = emptySetupHistory()
    for (let index = 0; index < SETUP_HISTORY_LIMIT + 5; index += 1) {
      const next = swapLayoutPieces(current, a, b)
      history = pushSetupHistory(history, current, next)
      current = next
    }
    expect(history.past).toHaveLength(SETUP_HISTORY_LIMIT)
    let steps = 0
    let layout = current
    let undone = undoSetupHistory(history, layout)
    while (undone) {
      steps += 1
      layout = undone.layout
      history = undone.history
      undone = undoSetupHistory(history, layout)
    }
    expect(steps).toBe(SETUP_HISTORY_LIMIT)
  })
})

function a0(layout: Layout): string {
  return nodeOfType(layout, 'flag')
}
function b0(layout: Layout): string {
  const a = a0(layout)
  return Object.entries(layout).find(([id, type]) => id !== a && type !== 'flag')?.[0] ?? ''
}

describe('阵型风险评估', () => {
  it('军旗相邻缺少地雷、炸弹或大子时提示风险', () => {
    const layout = createRandomLayout(0)
    const flagNode = nodeOfType(layout, 'flag')
    const weak: Layout = {}
    for (const id of Object.keys(layout)) weak[id] = 'regimentCommander'
    weak[flagNode] = 'flag'
    const risks = evaluateLayoutRisks(0, weak)
    const flagRisk = risks.find((risk) => risk.code === 'flag-weak')
    expect(flagRisk).toBeDefined()
    expect(flagRisk?.nodeIds).toContain(flagNode)
  })

  it('司令或军长位于最前排时提示风险', () => {
    const layout = createRandomLayout(0)
    const frontNode = homeNodeId(0, 5, 2)
    layout[frontNode] = 'commander'
    const risks = evaluateLayoutRisks(0, layout)
    const frontRisk = risks.find((risk) => risk.code === 'commander-front')
    expect(frontRisk).toBeDefined()
    expect(frontRisk?.nodeIds).toContain(frontNode)
  })

  it('两枚炸弹都远离主力时提示风险', () => {
    const base = baseRelativeLayout()
    const flagNode = homeNodeId(0, 0, 1)
    const commanderNode = homeNodeId(0, 0, 0)
    const bombA = homeNodeId(0, 5, 0)
    const bombB = homeNodeId(0, 5, 4)
    for (const id of [flagNode, commanderNode, bombA, bombB]) {
      delete base[id.replace(/^h0-/, '')]
    }
    base[flagNode.replace(/^h0-/, '')] = 'flag'
    base[commanderNode.replace(/^h0-/, '')] = 'commander'
    base[bombA.replace(/^h0-/, '')] = 'bomb'
    base[bombB.replace(/^h0-/, '')] = 'bomb'
    const layout: Layout = {}
    for (const [key, type] of Object.entries(base)) layout[`h0-${key}`] = type
    const risks = evaluateLayoutRisks(0, layout)
    expect(risks.some((risk) => risk.code === 'flag-weak')).toBe(false)
    expect(risks.some((risk) => risk.code === 'commander-front')).toBe(false)
    const bombRisk = risks.find((risk) => risk.code === 'bombs-away')
    expect(bombRisk).toBeDefined()
    expect(bombRisk?.nodeIds).toEqual(expect.arrayContaining([bombA, bombB]))
  })
})