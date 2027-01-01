import { describe, expect, it } from 'vitest'
import {
  createSavedLayoutEntry,
  LAYOUT_LIBRARY_LIMIT,
  LAYOUT_NAME_MAX_LENGTH,
  nextLayoutId,
  normalizeSavedLayouts,
  overwriteSavedLayoutEntry,
  renameSavedLayoutEntry,
  sortLayoutsByRecent,
  touchSavedLayoutUsage,
  type SavedLayout,
} from '../layoutLibrary'
import { createRandomLayout, toRelativeLayout } from '../../game/setup'

const cells = () => toRelativeLayout(0, createRandomLayout(0))

const makeEntry = (overrides: Partial<SavedLayout> = {}): SavedLayout => ({
  id: 'a',
  name: '布局甲',
  seat: 0,
  createdAt: 1000,
  updatedAt: 1000,
  lastUsedAt: 0,
  cells: cells(),
  ...overrides,
})

describe('布局库数据规范化', () => {
  it('旧版条目缺少 updatedAt / lastUsedAt 时自动补齐', () => {
    const legacyCells = toRelativeLayout(1, createRandomLayout(1))
    const legacy = [
      {
        id: 'old',
        name: '旧阵',
        seat: 1,
        createdAt: 1234,
        cells: legacyCells,
      },
    ]
    const normalized = normalizeSavedLayouts(legacy)
    expect(normalized).toHaveLength(1)
    expect(normalized[0].updatedAt).toBe(1234)
    expect(normalized[0].lastUsedAt).toBe(0)
  })

  it('过滤损坏条目、非法兵种、非法座位与重复 id', () => {
    const good = makeEntry({ id: 'ok' })
    const cleanCells = cells()
    const normalized = normalizeSavedLayouts([
      null,
      { ...good, id: 'bad-seat', seat: 7 },
      { ...good, id: 'bad-cells', cells: { '9-9': 'flag', '0-0': 'ufo' } },
      { ...good, id: 'hidden-cells', cells: { ...cleanCells, '0-0': 'hidden' } },
      { ...good, id: 'empty-cells', cells: {} },
      good,
      { ...good, name: '重复' },
      { ...good, id: 'clean', cells: { ...cleanCells, bad: 'mine' } },
    ])
    expect(normalized.map((item) => item.id)).toEqual(['ok', 'clean'])
    expect(normalized[1].cells).toEqual(cleanCells)
  })

  it('过滤与提交口径一致的非法布阵（如 25 枚炸弹），合法布局仍被收录', () => {
    const bombs = Object.fromEntries(
      Array.from({ length: 5 }, (_, r) =>
        Array.from({ length: 5 }, (_, c) => [`${r}-${c}`, 'bomb'] as const),
      ).flat(),
    )
    const valid = makeEntry({ id: 'valid' })
    const normalized = normalizeSavedLayouts([
      {
        id: 'bad-layout',
        name: '非法',
        seat: 0,
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
        lastUsedAt: 0,
        cells: bombs,
      },
      valid,
    ])
    expect(normalized.map((item) => item.id)).toEqual(['valid'])
    expect(normalized[0].cells).toEqual(valid.cells)
  })

  it('裁剪过长或空白名称并补齐默认值', () => {
    const normalized = normalizeSavedLayouts([
      { ...makeEntry(), name: '   ' },
      { ...makeEntry({ id: 'b' }), name: '名'.repeat(50) },
    ])
    expect(normalized[0].name).toBe('未命名布局')
    expect(normalized[1].name).toHaveLength(LAYOUT_NAME_MAX_LENGTH)
  })

  it('超过 30 条的合法布局按原顺序裁剪到上限', () => {
    const overLimit = Array.from({ length: LAYOUT_LIBRARY_LIMIT + 1 }, (_, index) =>
      makeEntry({ id: `l${index}`, name: `布局${index}` }),
    )
    const normalized = normalizeSavedLayouts(overLimit)
    expect(normalized).toHaveLength(LAYOUT_LIBRARY_LIMIT)
    expect(normalized.map((item) => item.id)).toEqual(
      overLimit.slice(0, LAYOUT_LIBRARY_LIMIT).map((item) => item.id),
    )
  })
})

describe('布局库重命名、覆盖与最近使用排序', () => {
  it('重命名会裁剪首尾空白，拒绝空名称与未知 id，且不改变使用时间', () => {
    const list = [makeEntry({ id: 'a', lastUsedAt: 500 })]
    const renamed = renameSavedLayoutEntry(list, 'a', '  新名字  ')
    expect(renamed[0].name).toBe('新名字')
    expect(renamed[0].lastUsedAt).toBe(500)
    expect(renameSavedLayoutEntry(list, 'a', '   ')).toBe(list)
    expect(renameSavedLayoutEntry(list, 'missing', '新名字')).toBe(list)
  })

  it('覆盖保存保留原记录位置、名称、创建时间与最近使用时间', () => {
    const list = [
      makeEntry({ id: 'a', name: '第一', createdAt: 100, updatedAt: 100, lastUsedAt: 500 }),
      makeEntry({ id: 'b', name: '第二', createdAt: 200, updatedAt: 200, lastUsedAt: 0 }),
    ]
    const replacement = toRelativeLayout(2, createRandomLayout(2))
    const next = overwriteSavedLayoutEntry(list, 'a', 2, replacement, 900)
    expect(next.map((item) => item.id)).toEqual(['a', 'b'])
    expect(next[0].name).toBe('第一')
    expect(next[0].seat).toBe(2)
    expect(next[0].createdAt).toBe(100)
    expect(next[0].lastUsedAt).toBe(500)
    expect(next[0].updatedAt).toBe(900)
    expect(next[0].cells).toEqual(replacement)
  })

  it('应用后更新最近使用时间并按最近使用时间排序，未使用的保持原顺序', () => {
    const list = [
      makeEntry({ id: 'a', lastUsedAt: 300 }),
      makeEntry({ id: 'b', lastUsedAt: 0 }),
      makeEntry({ id: 'c', lastUsedAt: 0 }),
    ]
    expect(sortLayoutsByRecent(list).map((item) => item.id)).toEqual(['a', 'b', 'c'])
    const touched = touchSavedLayoutUsage(list, 'c', 1000)
    expect(touched.map((item) => item.id)).toEqual(['c', 'a', 'b'])
    expect(touched[0].lastUsedAt).toBe(1000)
  })

  it('新建布局使用递增且不冲突的 id，并遵守名称长度限制', () => {
    const existing = [makeEntry({ id: `${(1000).toString(36)}-0` })]
    const id = nextLayoutId(existing, 0, 1000)
    expect(id).toBe(`${(1000).toString(36)}-0-2`)
    const entry = createSavedLayoutEntry(
      existing,
      0,
      '名'.repeat(LAYOUT_NAME_MAX_LENGTH + 5),
      cells(),
      1000,
    )
    expect(entry.id).toBe(id)
    expect(entry.name).toHaveLength(LAYOUT_NAME_MAX_LENGTH)
    expect(entry.lastUsedAt).toBe(0)
    expect(LAYOUT_LIBRARY_LIMIT).toBe(30)
  })

  it('超限数组重命名写回时按上限裁剪到 30 条', () => {
    const overLimit = Array.from({ length: LAYOUT_LIBRARY_LIMIT + 1 }, (_, index) =>
      makeEntry({ id: `l${index}`, name: `布局${index}` }),
    )
    const renamed = renameSavedLayoutEntry(overLimit, 'l0', '新名字')
    expect(renamed).toHaveLength(LAYOUT_LIBRARY_LIMIT)
    expect(renamed[0].name).toBe('新名字')
    expect(renamed.map((item) => item.id)).toEqual(
      overLimit.slice(0, LAYOUT_LIBRARY_LIMIT).map((item) => item.id),
    )
  })
})