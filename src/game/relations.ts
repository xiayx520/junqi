import { partnerOf, teamOf } from './pieces.ts'
import type { Seat, Team } from './types'

export type SeatRelation = 'self' | 'ally' | 'enemy'

export interface ParticipantContext {
  eliminated: Record<Seat, boolean>
  teams?: Record<Seat, Team>
  participants?: Record<Seat, boolean>
}

const SEATS: readonly Seat[] = [0, 1, 2, 3]

// 是否真实参赛座位：双人局空位会并入首家阵营并标记出局，
// 不能把它们当成“已出局队友”。优先读取显式参赛座位表；
// 旧存档 / 快照缺少该字段时按 3:1 阵营的对位格局推断：
// 对位双人只占一组对位座位，少数阵营座位与它的对位座位是两名参赛者，
// 另两个非对位大阵营座位是开局空位。若这两个空位没有同时出局（例如
// 真实四家 3:1 中两名大阵营玩家被淘汰、仍有非对位座位存活），则视为真实参赛座位。
export const isParticipantSeat = (
  seat: Seat,
  context: ParticipantContext,
): boolean => {
  if (context.participants) return Boolean(context.participants[seat])
  if (!context.eliminated[seat]) return true
  if (!context.teams) return true
  const teams: [Seat[], Seat[]] = [[], []]
  for (const item of SEATS) {
    const team = context.teams[item] ?? teamOf(item)
    teams[team].push(item)
  }
  const minorityTeam =
    teams[0].length === 1 && teams[1].length === 3
      ? 0
      : teams[1].length === 1 && teams[0].length === 3
        ? 1
        : null
  if (minorityTeam === null) return true
  const minoritySeat = teams[minorityTeam][0]
  if ((context.teams[seat] ?? teamOf(seat)) === minorityTeam) return true
  const partner = partnerOf(minoritySeat)
  const empties = teams[minorityTeam === 0 ? 1 : 0].filter((item) => item !== partner)
  if (empties.length !== 2) return true
  // 双人局的对位格局：非对位的两个大阵营座位都是空位（开局即出局）
  const duelEmptyPattern = empties.every((item) => context.eliminated[item])
  if (!duelEmptyPattern) return true
  return seat === partner
}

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