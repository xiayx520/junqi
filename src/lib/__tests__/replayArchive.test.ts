import { describe, expect, it } from 'vitest'
import { homeNodeId, nodesById } from '../../game/board'
import type { GameState, Piece, PieceType, Seat, Team } from '../../game/types'
import type { ArchivedReplay } from '../replayArchive'
import {
  addArchivedReplay,
  applyReplayArchiveLimit,
  createArchivedReplay,
  defaultReplayName,
  deleteArchivedReplay,
  normalizeArchivedReplays,
  renameArchivedReplay,
  REPLAY_ARCHIVE_LIMIT,
  replayWinnerText,
  toggleArchivedReplayFavorite,
} from '../replayArchive'

const emptyBoard = (): GameState['board'] =>
  Object.fromEntries(Object.keys(nodesById).map((nodeId) => [nodeId, null]))

const snapshot = (): GameState => ({
  board: emptyBoard(),
  turn: 0 as Seat,
  moveCount: 0,
  noCaptureMoves: 0,
  eliminated: { 0: false, 1: false, 2: false, 3: false },
  revealedFlags: { 0: false, 1: false, 2: false, 3: false },
  winner: null,
  lastMove: null,
  record: null,
})

const timeline = () => [snapshot()]

const piece = (id: string, type: PieceType, owner: Seat): Piece => ({ id, type, owner })

const duelTimeline = (): ArchivedReplay['timeline'] => {
  const teams: Record<Seat, Team> = { 0: 0, 1: 0, 2: 0, 3: 1 }
  const board = {
    ...emptyBoard(),
    [homeNodeId(1, 5, 2)]: piece('p1', 'engineer', 1),
    [homeNodeId(3, 5, 2)]: piece('p3', 'engineer', 3),
  }
  return [
    {
      ...snapshot(),
      board,
      teams,
      eliminated: { 0: true, 1: false, 2: true, 3: false },
    },
    {
      ...snapshot(),
      board,
      teams,
      eliminated: { 0: true, 1: false, 2: true, 3: false },
      turn: 1,
    },
  ] as ArchivedReplay['timeline']
}

const makeEntry = (overrides: Partial<ArchivedReplay> = {}): ArchivedReplay => ({
  id: 'r1',
  name: '对局甲',
  createdAt: 1000,
  mode: 'hotseat',
  playerNames: ['青衫客', '沙鸥', '北辰', '听雨'],
  moveCount: 10,
  winner: 0,
  favorite: false,
  rulesVersion: 10,
  timeline: timeline() as ArchivedReplay['timeline'],
  events: [],
  comments: {},
  perspective: 0,
  ...overrides,
})

describe('最近对局归档库数据规范化', () => {
  it('旧数据补齐默认字段，推断旧事件分类并清理越界评论', () => {
    const normalized = normalizeArchivedReplays([
      {
        id: 'old-1',
        createdAt: 1234,
        mode: 'unknown',
        timeline: [...timeline(), ...timeline()],
        events: [{ step: 99, text: '青衫客 投降，退出本局' }],
        comments: { 0: '开局', 5: '越界', bad: '忽略' },
      },
    ])
    expect(normalized).toHaveLength(1)
    const entry = normalized[0]
    expect(entry.mode).toBe('hotseat')
    expect(entry.name).toBe(defaultReplayName(1234, 'hotseat'))
    expect(entry.favorite).toBe(false)
    expect(entry.winner).toBeNull()
    expect(entry.perspective).toBe(0)
    expect(entry.playerNames).toEqual(['', '', '', ''])
    expect(entry.moveCount).toBe(0)
    expect(entry.rulesVersion).toBe(0)
    expect(entry.events).toHaveLength(1)
    expect(entry.events[0]).toMatchObject({ step: 1, kind: 'surrender', text: '青衫客 投降，退出本局' })
    expect(entry.comments).toEqual({ 0: '开局' })
  })

  it('过滤损坏条目、重复 id 与重复实例标识，并按时间倒序排列', () => {
    const good = makeEntry({ id: 'ok', createdAt: 500, instanceId: 'same' })
    const normalized = normalizeArchivedReplays([
      null,
      { ...good, id: 'bad-timeline', timeline: [] },
      { ...good, id: 'bad-board', timeline: [{ turn: 0 }] },
      { ...good, id: 'empty-board', timeline: [{ ...snapshot(), board: {} }] },
      { ...good, id: 'newer', createdAt: 900, favorite: true, instanceId: 'other' },
      good,
      { ...good, id: 'ok', name: '重复 id' },
      { ...good, id: 'dup-instance', name: '重复实例' },
      { ...good, id: 'bad-player-names', playerNames: 'x', instanceId: undefined },
    ])
    expect(normalized.map((item) => item.id)).toEqual(['newer', 'ok', 'bad-player-names'])
    expect(normalized[0].favorite).toBe(true)
    expect(normalized[2].playerNames).toEqual(['', '', '', ''])
  })

  it('非数组或对象包装的数据安全回退', () => {
    expect(normalizeArchivedReplays(null)).toEqual([])
    expect(normalizeArchivedReplays({ replays: 'bad' })).toEqual([])
    const wrapped = normalizeArchivedReplays({ replays: [makeEntry({ id: 'w' })] })
    expect(wrapped.map((item) => item.id)).toEqual(['w'])
  })
})

describe('最近对局归档与淘汰策略', () => {
  it('默认保留 12 局，超出时只淘汰最早的非收藏对局', () => {
    const entries = Array.from({ length: 14 }, (_, index) =>
      makeEntry({
        id: `r${index + 1}`,
        createdAt: index + 1,
        favorite: index + 1 === 1 || index + 1 === 2,
      }),
    )
    const kept = applyReplayArchiveLimit(entries)
    expect(kept).toHaveLength(REPLAY_ARCHIVE_LIMIT)
    const ids = kept.map((item) => item.id)
    // 最早的两局是收藏，受保护；淘汰 createdAt 为 3 和 4 的非收藏局
    expect(ids).toContain('r1')
    expect(ids).toContain('r2')
    expect(ids).not.toContain('r3')
    expect(ids).not.toContain('r4')
    expect(ids).toContain('r14')
  })

  it('收藏对局数量超过上限时全部保留，不误删收藏', () => {
    const entries = Array.from({ length: 13 }, (_, index) =>
      makeEntry({ id: `f${index + 1}`, createdAt: index + 1, favorite: true }),
    )
    expect(applyReplayArchiveLimit(entries)).toHaveLength(13)
  })

  it('按对局实例标识防重复收录', () => {
    const first = makeEntry({ id: 'r1', instanceId: 'game-a' })
    const list = addArchivedReplay([], first)
    const duplicate = makeEntry({ id: 'r2', instanceId: 'game-a' })
    const next = addArchivedReplay(list, duplicate)
    expect(next).toHaveLength(1)
    expect(next[0].id).toBe('r1')
  })

  it('新收录对局排在最前，超出时把最旧的非收藏局挤掉', () => {
    const existing = Array.from({ length: 12 }, (_, index) =>
      makeEntry({
        id: `old${index}`,
        createdAt: 100 + index,
        favorite: index === 0,
      }),
    )
    const fresh = makeEntry({ id: 'fresh', createdAt: 9999 })
    const next = addArchivedReplay(existing, fresh)
    expect(next).toHaveLength(12)
    expect(next[0].id).toBe('fresh')
    expect(next.some((item) => item.id === 'old0')).toBe(true)
    expect(next.some((item) => item.id === 'old1')).toBe(false)
  })

  it('创建归档时生成唯一 id、默认名称和胜负文案', () => {
    const date = new Date(2026, 11, 27, 9, 5).getTime()
    const existing = [makeEntry({ id: 'r-base' })]
    const first = createArchivedReplay(
      {
        createdAt: date,
        mode: 'ai',
        playerNames: ['青衫客', '沙鸥', '北辰', '听雨'],
        moveCount: 28,
        winner: 1,
        rulesVersion: 10,
        timeline: timeline() as ArchivedReplay['timeline'],
        events: [{ id: 1, step: 1, text: '青衫客 请求求和' }],
        perspective: 2,
      },
      existing,
    )
    expect(first.name).toBe('单机对战 · 12-27 09:05')
    expect(first.id).not.toBe('r-base')
    expect(first.events).toHaveLength(1)
    expect(first.events[0]).not.toBe(undefined)
    expect(replayWinnerText(first)).toBe('沙鸥、听雨 获胜')
    const second = createArchivedReplay(
      {
        createdAt: date,
        mode: 'hotseat',
        playerNames: ['甲', '乙', '丙', '丁'],
        moveCount: 1,
        winner: 'draw',
        rulesVersion: 10,
        timeline: timeline() as ArchivedReplay['timeline'],
        events: [],
        perspective: 0,
      },
      [...existing, first],
    )
    expect(second.id).not.toBe(first.id)
    expect(replayWinnerText(second)).toBe('和棋')
  })

  it('重命名裁剪长度与空白保护，收藏切换与删除只影响目标对局', () => {
    const list = [makeEntry({ id: 'a' }), makeEntry({ id: 'b', createdAt: 900 })]
    const renamed = renameArchivedReplay(list, 'a', '  新名字  ')
    expect(renamed[0].name).toBe('新名字')
    expect(renameArchivedReplay(list, 'a', '   ')[0].name).toBe('对局甲')
    expect(renameArchivedReplay(list, 'a', '名'.repeat(40))[0].name).toHaveLength(24)
    expect(renameArchivedReplay(list, 'missing', 'x')).toEqual(list)
    const toggled = toggleArchivedReplayFavorite(list, 'b')
    expect(toggled[1].favorite).toBe(true)
    expect(toggled[0].favorite).toBe(false)
    expect(deleteArchivedReplay(list, 'a').map((item) => item.id)).toEqual(['b'])
  })
})

describe('replayWinnerText 双人局胜方名字', () => {
  const names = ['', '张三', '', '李四']

  it('坐 1/3 位且带真实时间线时按 teams 判定 winner=0 的胜方', () => {
    const replay = makeEntry({ winner: 0, playerNames: names, timeline: duelTimeline() })
    expect(replayWinnerText(replay)).toBe('张三 获胜')
  })

  it('坐 1/3 位且带真实时间线时按 teams 判定 winner=1 的胜方', () => {
    const replay = makeEntry({ winner: 1, playerNames: names, timeline: duelTimeline() })
    expect(replayWinnerText(replay)).toBe('李四 获胜')
  })

  it('无时间线时对位双名按座位顺序映射 winner=0', () => {
    const replay = {
      winner: 0,
      playerNames: names,
    } as unknown as ArchivedReplay
    expect(replayWinnerText(replay)).toBe('张三 获胜')
  })

  it('无时间线时对位双名按座位顺序映射 winner=1', () => {
    const replay = {
      winner: 1,
      playerNames: names,
    } as unknown as ArchivedReplay
    expect(replayWinnerText(replay)).toBe('李四 获胜')
  })

  it('和棋与未分胜负文案保持不变', () => {
    expect(replayWinnerText(makeEntry({ winner: 'draw' }))).toBe('和棋')
    expect(replayWinnerText(makeEntry({ winner: null }))).toBe('未分胜负')
  })

  it('归档加载与创建保留 4 座位空位占位，不压缩双人局玩家名（R4B-04）', () => {
    const normalized = normalizeArchivedReplays([
      {
        ...makeEntry({ id: 'duel-1', winner: 1, playerNames: names }),
        timeline: duelTimeline(),
      },
    ])
    expect(normalized).toHaveLength(1)
    expect(normalized[0].playerNames).toEqual(['', '张三', '', '李四'])
    expect(replayWinnerText(normalized[0])).toBe('李四 获胜')

    const created = createArchivedReplay(
      {
        createdAt: 1000,
        mode: 'online',
        playerNames: ['', '  张三  ', '', '李四', '额外'],
        moveCount: 3,
        winner: 0,
        rulesVersion: 10,
        timeline: timeline() as ArchivedReplay['timeline'],
        events: [],
        perspective: 1,
      },
      [],
    )
    expect(created.playerNames).toEqual(['', '张三', '', '李四'])
  })

  it('旧版压缩玩家名数组按首帧参赛座位回填，不按数组下标错放到空座位（R6B-07）', () => {
    const normalized = normalizeArchivedReplays([
      makeEntry({
        id: 'legacy-compact',
        winner: 1,
        playerNames: ['张三', '李四'],
        timeline: duelTimeline(),
      }),
    ])
    expect(normalized).toHaveLength(1)
    expect(normalized[0].playerNames).toEqual(['', '张三', '', '李四'])
    expect(replayWinnerText(normalized[0])).toBe('李四 获胜')
  })
})