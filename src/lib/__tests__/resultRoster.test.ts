import { describe, expect, it } from 'vitest'
import type { Seat } from '../../game/types'
import { isWinnerSeat, winnerTeamSeats } from '../resultRoster'

const allSeats: Seat[] = [0, 1, 2, 3]

describe('winnerTeamSeats', () => {
  it('默认按奇偶归组', () => {
    expect(winnerTeamSeats(allSeats, undefined, 0)).toEqual([0, 2])
    expect(winnerTeamSeats(allSeats, undefined, 1)).toEqual([1, 3])
  })

  it('按 teams 映射归组：双人 0/2 对位时各自属于真实双方', () => {
    // 对局中 0 与 2 为对位，teams 把 0 分到 0 组、2 分到 1 组
    const teams: Record<Seat, 0 | 1> = { 0: 0, 1: 1, 2: 1, 3: 0 }
    expect(winnerTeamSeats(allSeats, teams, 0)).toEqual([0, 3])
    expect(winnerTeamSeats(allSeats, teams, 1)).toEqual([1, 2])
  })

  it('和棋 / 无胜者返回空数组', () => {
    expect(winnerTeamSeats(allSeats, undefined, 'draw')).toEqual([])
    expect(winnerTeamSeats(allSeats, undefined, null)).toEqual([])
  })

  it('胜方队友结算后离开房间时，仅按参战名单判定，不把缺席者算成胜方', () => {
    // 胜方为 0 组（座位 0、2），座位 2 已离开，参战名单只剩 0
    const participants: Seat[] = [0]
    const seats = winnerTeamSeats(participants, undefined, 0)
    expect(seats).toEqual([0])
    expect(isWinnerSeat(2, 0, seats)).toBe(false)
    expect(isWinnerSeat(0, 0, seats)).toBe(true)
  })
})
