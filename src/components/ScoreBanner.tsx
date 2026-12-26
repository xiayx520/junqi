import { memo } from 'react'
import { useJunqi } from '../store/gameStore'

export const ScoreBanner = memo(function ScoreBanner() {
  const teamA = useJunqi((state) =>
    state.profiles
      .filter((profile) => profile.seat === 0 || profile.seat === 2)
      .reduce((sum, profile) => sum + profile.score, 0),
  )
  const teamB = useJunqi((state) =>
    state.profiles
      .filter((profile) => profile.seat === 1 || profile.seat === 3)
      .reduce((sum, profile) => sum + profile.score, 0),
  )

  return (
    <div className="score-banner" title="双方累计积分">
      <span className="score-title">分数统计</span>
      <span className="score-team team-a">A {teamA}</span>
      <span className="score-vs">:</span>
      <span className="score-team team-b">B {teamB}</span>
    </div>
  )
})