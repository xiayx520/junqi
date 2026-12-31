export interface MobileZoomState {
  scale: number
  centerX: number
  centerY: number
}

export const MOBILE_ZOOM_STORAGE_KEY = 'junqi.mobileBoardZoom'
export const MOBILE_ZOOM_MIN = 1
export const MOBILE_ZOOM_MAX = 2.5
export const MOBILE_ZOOM_QUICK_SCALE = 1.8
export const DEFAULT_MOBILE_ZOOM: MobileZoomState = {
  scale: 1,
  centerX: 0.5,
  centerY: 0.5,
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

export const clampZoomScale = (scale: number): number => {
  if (!Number.isFinite(scale)) return MOBILE_ZOOM_MIN
  return clamp(scale, MOBILE_ZOOM_MIN, MOBILE_ZOOM_MAX)
}

export const clampCenterRatio = (ratio: number): number => {
  if (!Number.isFinite(ratio)) return 0.5
  return clamp(ratio, 0, 1)
}

export const pinchZoomScale = (
  startScale: number,
  startDistance: number,
  distance: number,
): number => {
  if (!Number.isFinite(startDistance) || startDistance <= 0) {
    return clampZoomScale(startScale)
  }
  if (!Number.isFinite(distance) || distance <= 0) return clampZoomScale(startScale)
  return clampZoomScale(startScale * (distance / startDistance))
}

/**
 * 根据视口内容尺寸与滚动位置计算视口中心在棋盘中的相对位置（0~1）。
 * 内容未超出视口时返回居中 0.5。
 */
export const scrollToCenterRatio = (
  scrollLeft: number,
  scrollTop: number,
  contentWidth: number,
  contentHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { centerX: number; centerY: number } => {
  const maxScrollX = Math.max(0, contentWidth - viewportWidth)
  const maxScrollY = Math.max(0, contentHeight - viewportHeight)
  return {
    centerX: maxScrollX > 0 ? clampCenterRatio(scrollLeft / maxScrollX) : 0.5,
    centerY: maxScrollY > 0 ? clampCenterRatio(scrollTop / maxScrollY) : 0.5,
  }
}

/** 根据相对中心位置反算滚动偏移，用于缩放、旋转和刷新后的视口恢复 */
export const centerRatioToScroll = (
  centerX: number,
  centerY: number,
  contentWidth: number,
  contentHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { scrollLeft: number; scrollTop: number } => {
  const maxScrollX = Math.max(0, contentWidth - viewportWidth)
  const maxScrollY = Math.max(0, contentHeight - viewportHeight)
  return {
    scrollLeft: clampCenterRatio(centerX) * maxScrollX,
    scrollTop: clampCenterRatio(centerY) * maxScrollY,
  }
}

const normalizeZoomState = (input: Partial<MobileZoomState> | null | undefined): MobileZoomState => ({
  scale: clampZoomScale(typeof input?.scale === 'number' ? input.scale : 1),
  centerX: clampCenterRatio(typeof input?.centerX === 'number' ? input.centerX : 0.5),
  centerY: clampCenterRatio(typeof input?.centerY === 'number' ? input.centerY : 0.5),
})

const resolveStorage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    // 受限环境下访问 localStorage 本身可能抛 SecurityError
    return null
  }
}

export const readMobileZoomState = (storage?: Pick<Storage, 'getItem'> | null): MobileZoomState => {
  const target = storage ?? resolveStorage()
  try {
    const raw = target?.getItem(MOBILE_ZOOM_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_MOBILE_ZOOM }
    const parsed = JSON.parse(raw) as Partial<MobileZoomState>
    return normalizeZoomState(parsed)
  } catch {
    return { ...DEFAULT_MOBILE_ZOOM }
  }
}

export const writeMobileZoomState = (
  state: MobileZoomState,
  storage?: Pick<Storage, 'setItem'> | null,
): void => {
  const target = storage ?? resolveStorage()
  if (!target) return
  try {
    target.setItem(MOBILE_ZOOM_STORAGE_KEY, JSON.stringify(normalizeZoomState(state)))
  } catch {
    // 忽略隐私模式或存储空间不足导致的写入失败
  }
}
