import { describe, expect, it } from 'vitest'
import {
  CONTRAST_AA_LARGE,
  CONTRAST_AA_NORMAL,
  contrastRatio,
  parseColor,
  relativeLuminance,
} from '../contrast'

describe('WCAG 对比度工具', () => {
  it('解析 hex / rgb 颜色', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255 })
    expect(parseColor('#1c5476')).toEqual({ r: 28, g: 84, b: 118 })
    expect(parseColor('rgb(12, 20, 30)')).toEqual({ r: 12, g: 20, b: 30 })
    expect(parseColor('rgba(12, 20, 30, 0.5)')).toEqual({ r: 12, g: 20, b: 30 })
    expect(parseColor('transparent')).toBeNull()
  })

  it('黑白对比度为 21:1', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 1)
  })

  it('相对亮度满足已知参考值', () => {
    const white = parseColor('#ffffff')!
    expect(relativeLuminance(white)).toBeCloseTo(1, 3)
  })

  it('对比度与前后景顺序无关', () => {
    expect(contrastRatio('#34657c', '#fffdf4')).toBeCloseTo(
      contrastRatio('#fffdf4', '#34657c'),
      5,
    )
  })

  it('阈值常量符合 WCAG AA', () => {
    expect(CONTRAST_AA_NORMAL).toBe(4.5)
    expect(CONTRAST_AA_LARGE).toBe(3)
  })
})
