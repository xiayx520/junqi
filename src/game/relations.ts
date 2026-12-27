import { teamOf } from './pieces.ts'
import type { Seat, Team } from './types'

export type SeatRelation = 'self' | 'ally' | 'enemy'

export type SeatShape = 'circle' | 'triangle' | 'square' | 'diamond'

// 阵营以对局 teams 为准：双人对战中对位两家会从默认队友改为敌人
export const sameSide = (
  teams: Record<Seat, Team> | undefined,
  a: Seat,
  b: Seat,
): boolean => {
  if (a === b) return true
  const teamA = teams?.[a] ?? teamOf(a)
  const teamB = teams?.[b] ?? teamOf(b)
  return teamA === teamB
}

export const seatRelation = (
  viewer: Seat | null,
  seat: Seat,
  teams?: Record<Seat, Team>,
): SeatRelation | null => {
  if (viewer === null) return null
  if (viewer === seat) return 'self'
  return sameSide(teams, viewer, seat) ? 'ally' : 'enemy'
}

// 色弱辅助：四方固定使用四种形状，与座位色和联盟徽记共同区分
export const seatShape = (seat: Seat): SeatShape => {
  switch (seat) {
    case 0:
      return 'circle'
    case 1:
      return 'triangle'
    case 2:
      return 'square'
    case 3:
      return 'diamond'
  }
}

export const SEAT_SHAPE_LABELS: Record<SeatShape, string> = {
  circle: '圆形',
  triangle: '三角形',
  square: '方形',
  diamond: '菱形',
}