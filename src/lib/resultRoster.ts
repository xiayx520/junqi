import { teamOf } from '../game/pieces'
import type { Seat, Team } from '../game/types'

// 结算 / 横幅阵营归组：基于参战名单与 teams 映射判定，不依赖座位是否仍被占用。
// 返回属于指定胜方阵营的座位；和棋或无胜者时返回空数组。
export const winnerTeamSeats = (
  participants: readonly Seat[],
  teams: Record<Seat, Team> | undefined,
  winner: Team | 'draw' | null,
): Seat[] => {
  if (winner === 'draw' || winner === null) return []
  return participants.filter((seat) => (teams?.[seat] ?? teamOf(seat)) === winner)
}

// 判断某个座位在结算结果中是否属于胜方
export const isWinnerSeat = (
  seat: Seat,
  winner: Team | 'draw' | null,
  winnerSeats: readonly Seat[],
): boolean => winner !== 'draw' && winner !== null && winnerSeats.includes(seat)
