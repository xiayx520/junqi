import { useJunqi } from '../store/gameStore'

export function ScoreBanner() {
  const state = useJunqi()
  const teamA = state.profiles
    .filter((profile) => profile.seat === 0 || profile.seat === 2)
    .reduce((sum, profile) => sum + profile.score, 0)
  const teamB = state.profiles
    .filter((profile) => profile.seat === 1 || profile.seat === 3)
    .reduce((sum, profile) => sum + profile.score, 0)

  return (
    <div className="score-banner" title="双方累计积分">
      <span className="score-title">分数统计</span>
      <span className="score-team team-a">A {teamA}</span>
      <span className="score-vs">:</span>
      <span className="score-team team-b">B {teamB}</span>
    </div>
  )
}
