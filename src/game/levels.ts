import type { PlayerProfile, Seat, Team } from './types'

export const LEVELS: Array<{ min: number; name: string }> = [
  { min: 0, name: '小兵' },
  { min: 10, name: '副班长' },
  { min: 20, name: '正班长' },
  { min: 30, name: '副排长' },
  { min: 50, name: '排长' },
  { min: 100, name: '副连长' },
  { min: 150, name: '连长' },
  { min: 220, name: '副营长' },
  { min: 350, name: '营长' },
  { min: 500, name: '副团长' },
  { min: 750, name: '团长' },
  { min: 1000, name: '副旅长' },
  { min: 1550, name: '旅长' },
  { min: 2150, name: '副师长' },
  { min: 3150, name: '师长' },
  { min: 5000, name: '副军长' },
  { min: 6350, name: '军长' },
  { min: 12750, name: '司令' },
]

export const levelForScore = (score: number): string => {
  let name = LEVELS[0].name
  for (const level of LEVELS) {
    if (score >= level.min) name = level.name
  }
  return name
}

export const nextLevelScore = (score: number): number | null => {
  for (const level of LEVELS) {
    if (score < level.min) return level.min
  }
  return null
}

export const winRate = (profile: PlayerProfile): number => {
  if (!profile.games) return 0
  return Math.round((profile.wins / profile.games) * 1000) / 10
}

export const gameCoins = (profile: PlayerProfile): number => 1000 + profile.score * 10

export const computeScores = (
  winner: Team | 'draw',
  moveCount: number,
): { scores: Record<Seat, number>; note: string } => {
  const scores: Record<Seat, number> = { 0: 0, 1: 0, 2: 0, 3: 0 }
  if (winner === 'draw') {
    return { scores, note: '和棋，双方不计分' }
  }
  const winnerSeats: Seat[] = winner === 0 ? [0, 2] : [1, 3]
  const loserSeats: Seat[] = winner === 0 ? [1, 3] : [0, 2]
  const winnerGetsPoint = moveCount >= 40
  for (const seat of winnerSeats) scores[seat] = winnerGetsPoint ? 2 : 0
  for (const seat of loserSeats) scores[seat] = -2
  return {
    scores,
    note: winnerGetsPoint ? '胜方 +2，负方 -2' : '不足40步结束，胜方不得分，负方 -2',
  }
}
