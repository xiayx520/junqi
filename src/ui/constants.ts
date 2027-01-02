import type { Vec } from '../game/types'

export const SCENE_W = 1280
export const SCENE_H = 900
// 棋盘保持正方形，上下左右四家旋转后格子与棋子比例完全一致
export const BOARD_SIZE = 850
export const BOARD_LEFT = 165
export const BOARD_TOP = 30
export const UNIT = BOARD_SIZE / 18

export const toBoardPx = (point: Vec): Vec => ({
  x: (point.x + 9) * UNIT,
  y: (point.y + 9) * UNIT,
})

// 棋子长边略收，左右两家竖向排列时行距更舒展
export const PIECE_W = 41
export const PIECE_H = 30
// 棋子行走动画时长：按路径段数递增，用于动画与战斗撞击特效同步
export const travelDuration = (segments: number) =>
  Math.max(140, Math.min(520, segments * 55))
export const NODE_HIT = 44
// 移动端触控最小目标（WCAG 2.2 2.5.8）：棋盘整体被 transform 缩放后，
// 落点命中区需按缩放比例补偿，屏幕上不得小于该值
export const MIN_TOUCH_TARGET_PX = 24
// 命中区补偿的板面上限，防止极小缩放下命中区过大；重叠命中区的目标正确性
// 由「最近落点重映射」保证（Board 内点击 / 按下统一取最近落点中心）
export const MAX_TOUCH_HIT_PX = 160
export const CELL_LONG = 38
export const CELL_SHORT = 29
// 行营相对棋子略小，视觉上更轻巧
export const CAMP_RADIUS = 18
export const HQ_RADIUS = 19
export const CENTER_SIZE = 21
