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
export const CELL_LONG = 38
export const CELL_SHORT = 29
// 行营相对棋子略小，视觉上更轻巧
export const CAMP_RADIUS = 18
export const HQ_RADIUS = 19
export const CENTER_SIZE = 21
