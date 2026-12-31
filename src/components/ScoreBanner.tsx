import { memo } from 'react'
import { winnerTeamSeats } from '../lib/resultRoster'
import { useJunqi } from '../store/gameStore'

export const ScoreBanner = memo(function ScoreBanner() {
  const profiles = useJunqi((state) => state.profiles)
  const teams = useJunqi((state) => state.game?.teams)
  const online = useJunqi((state) => state.settings.mode === 'online')

  const teamScore = (team: 0 | 1): number => {
    // 联机快照不下发座位累计分，本地档案分与房间无关，联机模式展示占位 0，避免误导
    if (online) return 0
    const seats = winnerTeamSeats(
      profiles.map((profile) => profile.seat),
      teams,
      team,
    )
    return profiles
      .filter((profile) => seats.includes(profile.seat))
      .reduce((sum, profile) => sum + profile.score, 0)
  }

  const teamA = teamScore(0)
  const teamB = teamScore(1)

  return (
    <div className="score-banner" title="双方累计积分">
      <span className="score-title">分数统计</span>
      <span className="score-team team-a">A {teamA}</span>
      <span className="score-vs">:</span>
      <span className="score-team team-b">B {teamB}</span>
    </div>
  )
})
