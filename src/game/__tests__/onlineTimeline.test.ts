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
  it('超时 / 跳过只推进回合时不会重复上一步战报', () => {
    const start = baseGame()
    const moved: GameState = { ...start, moveCount: 1, record: record(1) }
    const passed = advanceTurnFrom(moved, 0)
    const timeline = mergeOnlineTimeline([start, moved], passed)

    expect(timeline).toHaveLength(2)
    expect(timeline[1].turn).toBe(passed.turn)
    expect(uniqueRecordIndexes(timeline).size).toBe(1)
    expect(timeline[1].record?.index).toBe(1)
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
