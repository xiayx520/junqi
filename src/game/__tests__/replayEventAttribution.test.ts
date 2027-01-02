import { describe, expect, it } from 'vitest'
import type { Seat } from '../types'
import {
  inferReplayEventKind,
  inferReplayEventSeat,
  resolveReplayEventKind,
  resolveReplayEventSeat,
  systemEventMatchesReplayFilter,
  type ReplayLogContext,
} from '../replayAnalysis'

const context = (names: readonly string[], viewerSeat: number | null = null): ReplayLogContext => ({
  viewerSeat: viewerSeat as ReplayLogContext['viewerSeat'],
  playerNames: names,
})

describe('S7 复盘事件文本回退推断（旧数据兼容）', () => {
  it('合法昵称含「求和」「超时」等关键词不再误分类事件类型', () => {
    expect(inferReplayEventKind('求和 选择跳过（1/5）', ['求和', '求和者', 'P2', 'P3'])).toBe('skip')
    expect(inferReplayEventKind('求和者 选择跳过（1/5）', ['求和', '求和者', 'P2', 'P3'])).toBe('skip')
    expect(inferReplayEventKind('求和 选择跳过（1/5）')).toBe('skip')
    expect(inferReplayEventKind('超时 投降，退出本局', ['超时', 'B', 'C', 'D'])).toBe('surrender')
    expect(inferReplayEventKind('求和 请求求和，等待其他玩家 15 秒内确认')).toBe('draw')
    expect(inferReplayEventKind('求和请求超时，已取消')).toBe('draw')
    expect(inferReplayEventKind('求和 累计跳过达到 5 次，判负')).toBe('skip')
  })

  it('长昵称优先且要求句首边界，避免「小明」误抢「小明明」', () => {
    expect(inferReplayEventSeat('小明明 选择跳过（1/5）', ['小明', '小明明', '丙', '丁'])).toBe(1)
    expect(inferReplayEventSeat('求和者 选择跳过（1/5）', ['求和', '求和者', '丙', '丁'])).toBe(1)
    expect(inferReplayEventSeat('求和 选择跳过（1/5）', ['求和', '求和者', '丙', '丁'])).toBe(0)
    expect(inferReplayEventSeat('求和请求被拒绝', ['求和', '乙', '丙', '丁'])).toBeNull()
    expect(inferReplayEventSeat('本局和棋', ['求和', '乙', '丙', '丁'])).toBeNull()
  })

  it('结构化 seat/kind 优先于文本推断，seat:null 表示系统事件不回退', () => {
    const names = ['甲新', '甲', '丙', '丁']
    const legacy = { text: '甲 选择跳过（1/5）' }
    expect(resolveReplayEventKind(legacy, names)).toBe('skip')
    expect(resolveReplayEventSeat(legacy, names)).toBe(1)

    // 服务端下发结构化字段：历史事件归属 0 号位，不随 1 号位复用旧昵称改变
    const structured = { text: '甲 选择跳过（1/5）', seat: 0 as Seat, kind: 'skip' as const }
    expect(resolveReplayEventKind(structured, names)).toBe('skip')
    expect(resolveReplayEventSeat(structured, names)).toBe(0)

    const system = { text: '求和请求被拒绝', seat: null as Seat | null, kind: 'draw' as const }
    expect(resolveReplayEventSeat(system, ['求和', '乙', '丙', '丁'])).toBeNull()
    expect(systemEventMatchesReplayFilter(system, 'mine', context(['求和', '乙', '丙', '丁'], 0))).toBe(
      true,
    )
  })

  it('旧版筛选口径对无 seat 的事件仍回退文本推断', () => {
    const names = ['小明', '小明明', '丙', '丁']
    expect(
      systemEventMatchesReplayFilter({ text: '小明明 选择跳过（1/5）' }, 'mine', context(names, 1)),
    ).toBe(true)
    expect(
      systemEventMatchesReplayFilter({ text: '小明明 选择跳过（1/5）' }, 'mine', context(names, 0)),
    ).toBe(false)
  })
})
