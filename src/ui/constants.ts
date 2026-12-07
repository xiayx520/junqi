import type { Vec } from '../game/types'

export const SCENE_W = 1280
export const SCENE_H = 900
export const BOARD_SIZE = 800
export const BOARD_LEFT = 170
export const BOARD_TOP = 56
export const UNIT = BOARD_SIZE / 18

export const toBoardPx = (point: Vec): Vec => ({
  x: (point.x + 9) * UNIT,
  y: (point.y + 9) * UNIT,
})

export const PIECE_W = 38
export const PIECE_H = 27
// 棋子行走动画时长：按路径段数递增，用于动画与战斗撞击特效同步
export const travelDuration = (segments: number) =>
  Math.max(140, Math.min(520, segments * 55))
export const NODE_HIT = 38
export const CELL_LONG = 34
export const CELL_SHORT = 26
export const CAMP_RADIUS = 19
export const HQ_RADIUS = 17
export const CENTER_SIZE = 19
