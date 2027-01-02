import { describe, expect, it } from 'vitest'
import { mergeOnlineTimeline } from '../onlineTimeline'
import { createGame, cloneGame } from '../engine'
import { createRandomLayouts, mulberry32 } from '../setup'

const layouts = createRandomLayouts(mulberry32(20270102))
const base = createGame(layouts)

describe('onlineTimeline 房间来源守卫', () => {
  it('sameRoom=false 时以新房间首帧重建，不拼接旧时间线', () => {
    const local = cloneGame(base)
    local.record = { index: 1 } as typeof local.record
    const timeline = [cloneGame(base), local]
    const incoming = cloneGame(createGame(createRandomLayouts(mulberry32(999))))
    const merged = mergeOnlineTimeline(timeline, incoming, false)
    expect(merged).toHaveLength(1)
    expect(merged[0]?.record).toBeNull()
    expect(merged[0]?.moveCount).toBe(0)
  })

  it('sameRoom=true 时保留原有追加 / 替换末帧契约', () => {
    const timeline = [cloneGame(base)]
    const next = cloneGame(base)
    next.moveCount = 1
    next.turn = 1
    expect(mergeOnlineTimeline(timeline, next, true)).toHaveLength(2)
    expect(mergeOnlineTimeline(timeline, next, true)).toHaveLength(2)
  })

  it('缺省参数仍保持向后兼容的增量合并', () => {
    const timeline = [cloneGame(base)]
    const next = cloneGame(base)
    next.moveCount = 1
    expect(mergeOnlineTimeline(timeline, next)).toHaveLength(2)
  })
})
