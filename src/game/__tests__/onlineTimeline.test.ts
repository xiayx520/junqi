import { describe, expect, it } from 'vitest'
import { advanceTurnFrom, createGame } from '../engine'
import { mergeOnlineTimeline } from '../onlineTimeline'
import { createRandomLayouts } from '../setup'
import type { GameState, MoveRecord } from '../types'

const baseGame = () => createGame(createRandomLayouts())

const record = (index: number): MoveRecord => ({
  index,
  seat: 0,
  from: '下方1-1',
  to: '下方2-1',
  pieceType: 'commander',
  pieceId: `p${index}`,
  capturedType: null,
  capturedOwner: null,
  outcome: 'move',
  commanderDown: false,
})

const uniqueRecordIndexes = (timeline: GameState[]) =>
  new Set(
    timeline
      .map((item) => item.record?.index)
      .filter((index): index is number => typeof index === 'number'),
  )

describe('联机时间线合并', () => {
  it('超时 / 跳过推进回合时追加独立步骤，但战报不重复显示上一步走子', () => {
    const start = baseGame()
    const moved: GameState = { ...start, moveCount: 1, record: record(1) }
    const passed = advanceTurnFrom(moved, 0)
    const timeline = mergeOnlineTimeline([start, moved], passed)

    // 服务端终局回放时间线按操作追加，跳过也要占据独立一步，步号才能对齐
    expect(timeline).toHaveLength(3)
    expect(timeline[2].turn).toBe(passed.turn)
    // 跳过快照沿用上一步 record，走子记录本身仍然只出现一次
    expect(uniqueRecordIndexes(timeline).size).toBe(1)
    expect(timeline[2].record?.index).toBe(1)
  })

  it('连续跳过各自追加步骤，不会挤在同一步', () => {
    const start = baseGame()
    const moved: GameState = { ...start, moveCount: 1, record: record(1) }
    const pass1 = advanceTurnFrom(moved, 0)
    const afterPass1 = mergeOnlineTimeline([start, moved], pass1)
    const pass2 = advanceTurnFrom(pass1, pass1.turn)
    const afterPass2 = mergeOnlineTimeline(afterPass1, pass2)

    expect(afterPass2).toHaveLength(4)
    expect(afterPass2[2].turn).toBe(pass1.turn)
    expect(afterPass2[3].turn).toBe(pass2.turn)
    expect(uniqueRecordIndexes(afterPass2).size).toBe(1)
  })

  it('正常走子会追加新的时间线步骤', () => {
    const start = baseGame()
    const moved: GameState = { ...start, moveCount: 1, record: record(1) }
    const next: GameState = {
      ...moved,
      moveCount: 2,
      turn: 1,
      record: record(2),
    }
    const timeline = mergeOnlineTimeline([start, moved], next)

    expect(timeline).toHaveLength(3)
    expect(timeline[2].record?.index).toBe(2)
  })

  it('超时判负导致出局时仍追加时间线', () => {
    const start = baseGame()
    const moved: GameState = { ...start, moveCount: 1, record: record(1) }
    const eliminated: GameState = {
      ...moved,
      eliminated: { ...moved.eliminated, 0: true },
    }
    const timeline = mergeOnlineTimeline([start, moved], eliminated)

    expect(timeline).toHaveLength(3)
    expect(timeline[2].eliminated[0]).toBe(true)
  })
})
