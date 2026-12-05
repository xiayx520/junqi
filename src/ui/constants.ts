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
export const NODE_HIT = 38
export const CELL_LONG = 34
export const CELL_SHORT = 26
export const CAMP_RADIUS = 19
export const HQ_RADIUS = 17
export const CENTER_SIZE = 19
