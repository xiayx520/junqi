// 方向键邻居查找回归：基于真实棋盘几何（四个视角），防止边缘 / 旋转视角跨区大跳回归。
import { describe, expect, it } from 'vitest'
import { nodes, roadEdges, rotatedNodePos } from '../../game/board'
import { toBoardPx } from '../constants'
import {
  BOARD_ARROW_MAX_CROSS_RATIO,
  BOARD_ARROW_MAX_PRIMARY_DISTANCE,
  findDirectionalNeighbor,
  type BoardArrowDirection,
  type BoardPoint,
} from '../boardA11y'
import type { Seat } from '../../game/types'

const DIRECTIONS: BoardArrowDirection[] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']

const buildCoords = (perspective: Seat): Record<string, BoardPoint> => {
  const coords: Record<string, BoardPoint> = {}
  for (const node of nodes) coords[node.id] = toBoardPx(rotatedNodePos(node, perspective))
  return coords
}

describe('findDirectionalNeighbor 方向键邻居', () => {
  it('报告中的复现：h0-0-0 按左不再跨席跳到 h3-5-4，正上同列邻居正常可达', () => {
    const coords = buildCoords(0)
    expect(coords['h0-0-0']).toBeDefined()
    expect(findDirectionalNeighbor('h0-0-0', 'ArrowLeft', coords)).toBeNull()
    expect(findDirectionalNeighbor('h0-0-0', 'ArrowUp', coords)).toBe('h0-1-0')
    expect(findDirectionalNeighbor('h0-0-4', 'ArrowRight', coords)).toBeNull()
  })

  it.each([0, 1, 2, 3] as Seat[])('视角 %i：所有返回的邻居都满足主方向距离与方向占优约束', (perspective) => {
    const coords = buildCoords(perspective)
    for (const currentId of Object.keys(coords)) {
      for (const direction of DIRECTIONS) {
        const nextId = findDirectionalNeighbor(currentId, direction, coords)
        if (nextId === null) continue
        const current = coords[currentId]
        const next = coords[nextId]
        const dx = next.x - current.x
        const dy = next.y - current.y
        const primary =
          direction === 'ArrowRight'
            ? dx
            : direction === 'ArrowLeft'
              ? -dx
              : direction === 'ArrowDown'
                ? dy
                : -dy
        const cross = Math.abs(
          direction === 'ArrowLeft' || direction === 'ArrowRight' ? dy : dx,
        )
        expect(primary, `${currentId} --${direction}--> ${nextId} 主方向距离`).toBeGreaterThan(0.5)
        expect(
          primary,
          `${currentId} --${direction}--> ${nextId} 不应跨过中间区域`,
        ).toBeLessThanOrEqual(BOARD_ARROW_MAX_PRIMARY_DISTANCE)
        expect(
          cross,
          `${currentId} --${direction}--> ${nextId} 横向偏移不应超过主方向`,
        ).toBeLessThanOrEqual(primary * BOARD_ARROW_MAX_CROSS_RATIO + 1e-6)
      }
    }
  })

  it.each([0, 1, 2, 3] as Seat[])(
    '视角 %i：同一行 / 列一格以内的直接邻居仍可按方向键到达',
    (perspective) => {
      const coords = buildCoords(perspective)
      let reachablePairs = 0
      for (const [aId, bId] of roadEdges) {
        const a = coords[aId]
        const b = coords[bId]
        if (!a || !b) continue
        const dx = b.x - a.x
        const dy = b.y - a.y
        // 只验证严格同行 / 同列（横向偏移为 0）的道路相邻：按对应方向必须命中该邻居
        if (Math.abs(dy) < 0.5 && Math.abs(dx) > 0.5) {
          const direction: BoardArrowDirection = dx > 0 ? 'ArrowRight' : 'ArrowLeft'
          expect(findDirectionalNeighbor(aId, direction, coords)).toBe(bId)
          reachablePairs += 1
        }
        if (Math.abs(dx) < 0.5 && Math.abs(dy) > 0.5) {
          const direction: BoardArrowDirection = dy > 0 ? 'ArrowDown' : 'ArrowUp'
          expect(findDirectionalNeighbor(aId, direction, coords)).toBe(bId)
          reachablePairs += 1
        }
      }
      // 全盘同行 / 同列道路相邻数量应保持在合理量级，防止算法过度收缩
      expect(reachablePairs).toBeGreaterThan(80)
    },
  )

  it('未知名与空坐标表安全返回 null', () => {
    const coords = buildCoords(0)
    expect(findDirectionalNeighbor('no-such-node', 'ArrowUp', coords)).toBeNull()
    expect(findDirectionalNeighbor('h0-0-0', 'ArrowUp', {})).toBeNull()
  })
})
