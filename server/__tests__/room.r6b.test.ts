import { describe, expect, it } from 'vitest'
import { nodesById } from '../../src/game/board'
import { PIECE_DEFS } from '../../src/game/pieces'
import { createRandomLayouts } from '../../src/game/setup'
import type { Layout } from '../../src/game/types'
import {
  buildSnapshot,
  createRoom,
  joinRoom,
  normalizeRestoredRoom,
  type JunqiRoom,
} from '../room'

const ownerToken = 'owner-r6b'

describe('R6B-02 恢复层嵌套数据契约清洗', () => {
  it('清洗损坏的 replayEvents 与 chat，快照不携带非法条目且保留合法条目', () => {
    const room = createRoom('R6B2', ownerToken, '甲', 'dark')
    room.replayEvents = [
      null,
      { step: 'not-a-number', text: 42 },
      { step: 1, text: '   ' },
      { step: 999, text: '  保留事件  ' },
    ] as unknown as JunqiRoom['replayEvents']
    room.chat = [
      null,
      { id: 'x', seat: 'bad', name: 123 },
      { id: 5, seat: 1, name: '  乙  ', text: '  你好  ', time: 123.9 },
    ] as unknown as JunqiRoom['chat']

    expect(normalizeRestoredRoom(room)).toBe(true)
    const snapshot = buildSnapshot(room, 0, ownerToken)
    expect(snapshot.replayEvents).toEqual([{ step: 0, text: '保留事件' }])
    expect(snapshot.chat).toEqual([
      { id: 5, seat: 1, name: '乙', text: '你好', time: 123 },
    ])
    for (const event of snapshot.replayEvents) {
      expect(typeof event.text).toBe('string')
      expect(event.text.trim()).not.toBe('')
      expect(Number.isFinite(event.step)).toBe(true)
    }
    for (const item of snapshot.chat) {
      expect(Number.isInteger(item.id)).toBe(true)
      expect(typeof item.name).toBe('string')
      expect(typeof item.text).toBe('string')
      expect(Number.isFinite(item.time)).toBe(true)
    }
  })

  it('校验布局落点所属座位与棋种，剔除非法节点和非法棋种后再下发快照', () => {
    const room = createRoom('R6B3', ownerToken, '甲', 'dark')
    expect(joinRoom(room, 'seat-1', '乙').ok).toBe(true)
    const valid = createRandomLayouts()[0] as Layout
    const [validNode, validType] = Object.entries(valid)[0] as [string, Layout[string]]
    expect(nodesById[validNode]?.seat).toBe(0)

    const hiddenNode = Object.keys(nodesById).find(
      (nodeId) => nodesById[nodeId]?.seat === 0 && nodeId !== validNode,
    )!
    const restored = JSON.parse(JSON.stringify(room)) as JunqiRoom
    restored.layouts = {
      0: { [validNode]: validType, [hiddenNode]: 'hidden', 'h1-0-0': 'engineer', 'bad-node': 'king' },
      1: { 'h1-0-0': 'king', 'bad-node': 123 },
      2: {},
      3: {},
    } as unknown as JunqiRoom['layouts']

    expect(normalizeRestoredRoom(restored)).toBe(true)
    const snapshot = buildSnapshot(restored, 0, ownerToken)
    expect(snapshot.layouts[0]).toEqual({ [validNode]: validType })
    expect(snapshot.layouts[1]).toEqual({})
    for (const layout of Object.values(snapshot.layouts)) {
      for (const [nodeId, type] of Object.entries(layout)) {
        expect(nodesById[nodeId]).toBeTruthy()
        expect(type in PIECE_DEFS).toBe(true)
      }
    }
  })
})
