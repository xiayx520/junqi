import { describe, expect, it } from 'vitest'
import {
  cleanRoomCode,
  MAX_COMMENT_LENGTH,
  MAX_PLAYER_NAME_LENGTH,
  maxLengthForGraphemes,
  normalizeDisplayName,
  normalizePlayerNames,
  normalizeTimestamp,
  truncateByCodePoint,
  truncateGrapheme,
} from '../text'

describe('截断工具', () => {
  it('按码点截断不会切断 emoji 代理对', () => {
    const text = 'a🌉b'
    expect(truncateByCodePoint(text, 2)).toBe('a🌉')
    expect(truncateByCodePoint(text, 1)).toBe('a')
  })

  it('按字素截断保留完整组合表情', () => {
    const family = '👨‍👩‍👧'
    expect(truncateGrapheme(family, 1)).toBe(family)
    expect(truncateGrapheme('👨‍👩‍👧x', 2)).toBe(`${family}x`)
  })

  it('normalizeDisplayName 空值回退默认名并截断', () => {
    expect(normalizeDisplayName('   ', 8, '默认')).toBe('默认')
    expect(normalizeDisplayName(123, 8, '默认')).toBe('默认')
    expect(normalizeDisplayName('甲乙丙丁戊己庚辛壬癸', 8, '默认')).toBe('甲乙丙丁戊己庚辛')
  })

  it('maxLengthForGraphemes 只作防滥用码元上限，不截断 65 码元的合法组合字素', () => {
    const stacked = 'a' + '\u0301'.repeat(64)
    const eight = stacked.repeat(MAX_PLAYER_NAME_LENGTH)
    const comment = stacked.repeat(MAX_COMMENT_LENGTH)
    expect(truncateGrapheme(eight, MAX_PLAYER_NAME_LENGTH)).toBe(eight)
    expect(truncateGrapheme(comment, MAX_COMMENT_LENGTH)).toBe(comment)
    expect(maxLengthForGraphemes(MAX_PLAYER_NAME_LENGTH)).toBeGreaterThanOrEqual(eight.length)
    expect(maxLengthForGraphemes(MAX_COMMENT_LENGTH)).toBeGreaterThanOrEqual(comment.length)
  })
})

describe('cleanRoomCode', () => {
  it('仅保留 A-Z0-9 并转大写截到 4 位', () => {
    expect(cleanRoomCode('ab 1!c')).toBe('AB1C')
    expect(cleanRoomCode('x-y_Z')).toBe('XYZ')
    expect(cleanRoomCode('汉字AB12')).toBe('AB12')
    expect(cleanRoomCode('ABCDE')).toBe('ABCD')
  })
})

describe('normalizeTimestamp', () => {
  it('拒绝非法时间戳（NaN、负数、超大值、未来过远）', () => {
    expect(normalizeTimestamp(Number.NaN)).toBeNull()
    expect(normalizeTimestamp(-5)).toBeNull()
    expect(normalizeTimestamp(1e308)).toBeNull()
    expect(normalizeTimestamp(Date.now() + 366 * 24 * 3600 * 1000)).toBeNull()
  })

  it('接受合理时间戳并取整', () => {
    const now = Date.now()
    expect(normalizeTimestamp(now - 1000, now)).toBe(now - 1000)
    expect(normalizeTimestamp(now + 1.7, now)).toBe(now + 2)
  })
})

describe('normalizePlayerNames', () => {
  it('非数组回退空数组', () => {
    expect(normalizePlayerNames(null)).toEqual([])
    expect(normalizePlayerNames('abc')).toEqual([])
  })

  it('过滤非字符串、去空白、截断并限制最多 4 个', () => {
    const result = normalizePlayerNames([
      '  北辰 ',
      42,
      null,
      '沙阵风',
      '北听',
      '青衫客',
      '超长昵称甲乙丙丁戊己',
    ])
    expect(result).toEqual(['北辰', '沙阵风', '北听', '青衫客'])
    expect(result[3].length).toBeLessThanOrEqual(8)
  })
})
