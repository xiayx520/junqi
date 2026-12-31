import { describe, expect, it } from 'vitest'
import { describeNode } from '../boardA11y'

describe('棋盘落点无障碍名称', () => {
  it('归属席位的兵站空位', () => {
    expect(
      describeNode({ seat: 0, row: 2, col: 3, kind: 'normal' }),
    ).toBe('下方 第3行 第4列 兵站 空位')
  })

  it('归属席位的行营带棋子', () => {
    expect(
      describeNode({ seat: 2, row: 0, col: 1, kind: 'camp' }, '排长'),
    ).toBe('上方 第1行 第2列 行营 排长')
  })

  it('大本营未知棋子', () => {
    expect(
      describeNode({ seat: 1, row: 3, col: 0, kind: 'hq' }, '未知棋子'),
    ).toBe('右方 第4行 第1列 大本营 未知棋子')
  })

  it('中央九宫空位', () => {
    expect(describeNode({ seat: null, row: 3, col: 3, kind: 'center' })).toBe(
      '中央九宫 空位',
    )
  })
})
