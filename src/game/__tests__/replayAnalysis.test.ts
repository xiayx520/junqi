import { describe, expect, it } from 'vitest'
import type { GameState, MoveRecord, Seat } from '../types'
import {
  buildKeyEventIndex,
  buildReplayLogEntries,
  filterReplayLogEntries,
  findNextKeyStep,
  findPrevKeyStep,
  inferReplayEventKind,
  inferReplayEventSeat,
  normalizeReplaySpeed,
  REPLAY_BASE_DELAY_MS,
  replayStepDelay,
  systemEventMatchesReplayFilter,
  type ReplayEvent,
  type ReplayLogContext,
} from '../replayAnalysis'

const emptySeats = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })

const state = (overrides: Partial<GameState> = {}): GameState => ({
  board: {},
  turn: 0,
  moveCount: 0,
  noCaptureMoves: 0,
  eliminated: emptySeats(),
  revealedFlags: emptySeats(),
  winner: null,
  lastMove: null,
  record: null,
  ...overrides,
})

const record = (overrides: Partial<MoveRecord> = {}): MoveRecord => ({
  index: 1,
  seat: 0,
  from: 'a',
  to: 'b',
  pieceType: 'companyCommander',
  pieceId: 'p1',
  capturedType: null,
  capturedOwner: null,
  outcome: 'move',
  commanderDown: false,
  ...overrides,
})

describe('关键事件索引', () => {
  it('识别吃子、亮旗、出局与夺旗，夺旗 / 军旗被毁不计入亮旗，并忽略沿用上一条记录的跳过快照', () => {
    const firstCapture = record({
      index: 1,
      outcome: 'attackerWins',
      capturedType: 'commander',
      capturedOwner: 1,
      commanderDown: true,
    })
    const flagCapture = record({
      index: 2,
      seat: 0,
      outcome: 'flagCaptured',
      capturedType: 'flag',
      capturedOwner: 2,
      flagDown: true,
    })
    const moveOnly = record({ index: 3, outcome: 'move' })
    const bothDie = record({
      index: 4,
      seat: 1,
      outcome: 'bothDie',
      capturedType: 'commander',
      capturedOwner: 3,
      commanderDown: true,
    })
    const timeline: GameState[] = [
      state({ moveCount: 0 }),
      state({ record: firstCapture, moveCount: 1 }),
      // 跳过快照沿用上一条记录，不应重复计入吃子 / 亮旗
      state({ record: firstCapture, moveCount: 1 }),
      state({
        record: flagCapture,
        moveCount: 2,
        eliminated: { ...emptySeats(), 2: true },
      }),
      state({
        record: moveOnly,
        moveCount: 3,
        revealedFlags: { ...emptySeats(), 1: true },
      }),
      state({ record: bothDie, moveCount: 4 }),
    ]
    const index = buildKeyEventIndex(timeline)
    expect(index.capture).toEqual([1, 3, 5])
    expect(index.flag).toEqual([3])
    expect(index.eliminate).toEqual([3])
    // 第 3 步是夺旗（flagDown），没有司令阵亡也没有军旗公开状态变化，不应计入亮旗
    expect(index.reveal).toEqual([1, 4, 5])
    expect(index.flag).not.toContain(4)
  })

  it('上一处 / 下一处关键事件支持循环跳转，连续下一处能回到第一次', () => {
    const steps = [1, 3, 5]
    expect(findPrevKeyStep(steps, 0)).toBeNull()
    // 已在第一处时上一处循环到最后一处
    expect(findPrevKeyStep(steps, 1)).toBe(5)
    expect(findPrevKeyStep(steps, 2)).toBe(1)
    expect(findPrevKeyStep(steps, 4)).toBe(3)
    expect(findPrevKeyStep(steps, 5)).toBe(3)
    expect(findNextKeyStep(steps, 0)).toBe(1)
    expect(findNextKeyStep(steps, 3)).toBe(5)
    // 已在最后一处时下一处循环回到第一处
    expect(findNextKeyStep(steps, 5)).toBe(1)
    expect(findNextKeyStep(steps, 7)).toBe(1)
    // 空数组没有目标，避免循环引用未定义元素
    expect(findPrevKeyStep([], 3)).toBeNull()
    expect(findNextKeyStep([], 3)).toBeNull()
  })
})

describe('复盘事件分类与旧文本推断', () => {
  it('按文本关键字推断事件类型', () => {
    expect(inferReplayEventKind('青衫客 选择跳过（1/5）')).toBe('skip')
    expect(inferReplayEventKind('沙鸥 超时未行动（2/5）')).toBe('timeout')
    expect(inferReplayEventKind('北辰 累计跳过达到 5 次，判负')).toBe('skip')
    expect(inferReplayEventKind('听雨 投降，退出本局')).toBe('surrender')
    expect(inferReplayEventKind('青衫客 逃跑')).toBe('escape')
    expect(inferReplayEventKind('青衫客 请求求和')).toBe('draw')
    expect(inferReplayEventKind('求和请求超时，已取消')).toBe('draw')
    expect(inferReplayEventKind('北辰 出局')).toBe('eliminate')
    expect(inferReplayEventKind('某玩家被判负')).toBe('forfeit')
    expect(inferReplayEventKind('对局开始，由 青衫客 先走')).toBe('system')
  })

  it('根据玩家昵称推断事件所属座位', () => {
    const names = ['青衫客', '沙鸥', '北辰', '听雨']
    expect(inferReplayEventSeat('青衫客 选择跳过（1/5）', names)).toBe(0)
    expect(inferReplayEventSeat('听雨 投降，退出本局', names)).toBe(3)
    expect(inferReplayEventSeat('本局和棋', names)).toBeNull()
  })
})

describe('复盘播放速度', () => {
  it('0.5× / 1× / 2× / 4× 对应 1640 / 820 / 410 / 205 毫秒', () => {
    expect(REPLAY_BASE_DELAY_MS).toBe(820)
    expect(replayStepDelay(0.5)).toBe(1640)
    expect(replayStepDelay(1)).toBe(820)
    expect(replayStepDelay(2)).toBe(410)
    expect(replayStepDelay(4)).toBe(205)
  })

  it('非法速度回退到 1×', () => {
    expect(normalizeReplaySpeed(2)).toBe(2)
    expect(normalizeReplaySpeed(3)).toBe(1)
    expect(normalizeReplaySpeed('4')).toBe(1)
    expect(normalizeReplaySpeed(undefined)).toBe(1)
  })
})

describe('复盘战报筛选', () => {
  const timeline: GameState[] = [
    state({ moveCount: 0 }),
    state({
      moveCount: 1,
      record: record({ index: 1, seat: 0, outcome: 'move', pieceId: 'p0' }),
    }),
    state({
      moveCount: 2,
      record: record({
        index: 2,
        seat: 1,
        outcome: 'attackerWins',
        pieceId: 'p1',
        capturedOwner: 0,
        capturedType: 'companyCommander',
      }),
    }),
    // 跳过步骤沿用记录 2，不应重复展示
    state({
      moveCount: 2,
      record: record({
        index: 2,
        seat: 1,
        outcome: 'attackerWins',
        pieceId: 'p1',
        capturedOwner: 0,
        capturedType: 'companyCommander',
      }),
    }),
    state({
      moveCount: 3,
      record: record({ index: 3, seat: 2, outcome: 'bothDie', pieceId: 'p2', capturedOwner: 3 }),
    }),
  ]
  const events: ReplayEvent[] = [
    { id: 1, step: 1, text: '青衫客 请求求和', kind: 'draw', seat: 0 },
    { id: 2, step: 2, text: '北辰 出局', kind: 'eliminate', seat: 2 },
    { id: 3, step: 2, text: '其他玩家均同意求和，本局和棋', kind: 'draw' },
  ]
  const context = (viewerSeat: Seat | null): ReplayLogContext => ({
    viewerSeat,
    teams: { 0: 0, 1: 1, 2: 0, 3: 1 },
    playerNames: ['青衫客', '沙鸥', '北辰', '听雨'],
  })

  it('按步交错生成条目，重复记录只出现一次，并补上终局结算', () => {
    const entries = buildReplayLogEntries(timeline, events, 4, {
      text: '青衫客、北辰 一方获胜。本局和棋不存在',
      step: 4,
    })
    expect(entries.filter((entry) => entry.type === 'record')).toHaveLength(3)
    expect(entries.map((entry) => entry.type)).toEqual([
      'record',
      'event',
      'record',
      'event',
      'event',
      'record',
      'event',
    ])
    const finalEntry = entries[entries.length - 1]
    expect(finalEntry.type).toBe('event')
    if (finalEntry.type === 'event') expect(finalEntry.step).toBe(4)
  })

  it('吃子筛选仅保留有战斗结果的走子', () => {
    const entries = buildReplayLogEntries(timeline, events, 4)
    const captures = filterReplayLogEntries(entries, 'captures', context(0))
    expect(captures.every((entry) => entry.type === 'record')).toBe(true)
    expect(captures.map((entry) => entry.step)).toEqual([2, 4])
  })

  it('系统事件筛选仅保留事件条目', () => {
    const entries = buildReplayLogEntries(timeline, events, 4)
    const system = filterReplayLogEntries(entries, 'system', context(0))
    expect(system).toHaveLength(3)
    expect(system.every((entry) => entry.type === 'event')).toBe(true)
  })

  it('我的阵营保留我方走子、我方被吃、我方相关与中立系统事件', () => {
    const entries = buildReplayLogEntries(timeline, events, 4)
    // 座位 0（青衫客）属于 0 队，与 2 号北辰同队
    const mine = filterReplayLogEntries(entries, 'mine', context(0))
    const summary = mine.map((entry) =>
      entry.type === 'record'
        ? `rec:${entry.record.seat}:${entry.record.capturedOwner ?? '-'}`
        : `evt:${entry.event.text}`,
    )
    // 座位 0 的移动、座位 1 吃掉我方 0 号、座位 2 同队走子
    expect(summary).toContain('rec:0:-')
    expect(summary).toContain('rec:1:0')
    expect(summary).toContain('rec:2:3')
    // 我方 0 请求求和、同队 2 出局、未标注座位的和棋结算保留
    expect(summary).toContain('evt:青衫客 请求求和')
    expect(summary).toContain('evt:北辰 出局')
    expect(summary).toContain('evt:其他玩家均同意求和，本局和棋')

    // 视角为 1 号（1 队）时只保留 1 队的走子 / 被吃与 1 号相关事件
    const other = filterReplayLogEntries(entries, 'mine', context(1))
    const otherSummary = other.map((entry) =>
      entry.type === 'record'
        ? `rec:${entry.record.seat}:${entry.record.capturedOwner ?? '-'}`
        : `evt:${entry.event.text}`,
    )
    expect(otherSummary).toContain('rec:1:0')
    expect(otherSummary).toContain('rec:2:3')
    expect(otherSummary).not.toContain('evt:青衫客 请求求和')
    expect(otherSummary).not.toContain('evt:北辰 出局')
    expect(otherSummary).toContain('evt:其他玩家均同意求和，本局和棋')
  })

  it('无视角座位时“我的阵营”不匹配未标注事件', () => {
    expect(systemEventMatchesReplayFilter({ text: '青衫客 请求求和', seat: 0 }, 'mine', context(null))).toBe(false)
    const entries = buildReplayLogEntries(timeline, events, 4)
    expect(filterReplayLogEntries(entries, 'mine', context(null))).toEqual([])
  })
})