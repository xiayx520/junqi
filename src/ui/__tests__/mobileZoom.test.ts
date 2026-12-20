import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MOBILE_ZOOM,
  MOBILE_ZOOM_STORAGE_KEY,
  centerRatioToScroll,
  clampZoomScale,
  pinchZoomScale,
  readMobileZoomState,
  scrollToCenterRatio,
  writeMobileZoomState,
} from '../mobileZoom.ts'

const createStorage = () => {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
  }
}

describe('移动端棋盘缩放辅助函数', () => {
  it('缩放倍数限制在 1x 到 2.5x', () => {
    expect(clampZoomScale(0.5)).toBe(1)
    expect(clampZoomScale(1.8)).toBe(1.8)
    expect(clampZoomScale(5)).toBe(2.5)
    expect(clampZoomScale(Number.NaN)).toBe(1)
  })

  it('双指距离变化按比例计算缩放', () => {
    expect(pinchZoomScale(1, 100, 150)).toBe(1.5)
    expect(pinchZoomScale(1.5, 100, 300)).toBe(2.5)
    expect(pinchZoomScale(1, 0, 100)).toBe(1)
  })

  it('滚动位置与中心比例可以互相还原', () => {
    const ratio = scrollToCenterRatio(300, 600, 1000, 1400, 400, 600)
    expect(ratio.centerX).toBeCloseTo(0.5)
    expect(ratio.centerY).toBeCloseTo(0.75)
    const scroll = centerRatioToScroll(ratio.centerX, ratio.centerY, 1000, 1400, 400, 600)
    expect(scroll.scrollLeft).toBeCloseTo(300)
    expect(scroll.scrollTop).toBeCloseTo(600)
  })

  it('内容小于视口时中心固定在中间，不产生滚动', () => {
    expect(scrollToCenterRatio(0, 0, 300, 300, 400, 400)).toEqual({
      centerX: 0.5,
      centerY: 0.5,
    })
    expect(centerRatioToScroll(0.8, 0.2, 300, 300, 400, 400)).toEqual({
      scrollLeft: 0,
      scrollTop: 0,
    })
  })

  it('缩放状态可读写并容错非法数据', () => {
    const storage = createStorage()
    writeMobileZoomState({ scale: 1.8, centerX: 0.3, centerY: 0.7 }, storage)
    expect(readMobileZoomState(storage)).toEqual({ scale: 1.8, centerX: 0.3, centerY: 0.7 })

    storage.setItem(MOBILE_ZOOM_STORAGE_KEY, '{invalid')
    expect(readMobileZoomState(storage)).toEqual(DEFAULT_MOBILE_ZOOM)

    storage.setItem(MOBILE_ZOOM_STORAGE_KEY, JSON.stringify({ scale: 9, centerX: -1 }))
    expect(readMobileZoomState(storage)).toEqual({ scale: 2.5, centerX: 0, centerY: 0.5 })
  })
})
