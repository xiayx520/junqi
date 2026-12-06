import { useEffect, useState } from 'react'
import { AiController } from './components/AiController'
import { Board } from './components/Board'
import { ChatPanel } from './components/ChatPanel'
import { HandoffOverlay } from './components/HandoffOverlay'
import { Modals } from './components/Modals'
import { PlayerCard } from './components/PlayerCard'
import { QuickChat } from './components/QuickChat'
import { ScoreBanner } from './components/ScoreBanner'
import { SetupBar } from './components/SetupBar'
import { SideActions } from './components/SideActions'
import { StatsPanel } from './components/StatsPanel'
import { StepPanel } from './components/StepPanel'
import { Toast } from './components/Toast'
import { TopBar } from './components/TopBar'
import type { Seat } from './game/types'
import { SCENE_H, SCENE_W } from './ui/constants'
import './styles.css'

const computeScale = () => {
  if (typeof window === 'undefined') return 1
  return Math.min(window.innerWidth / SCENE_W, window.innerHeight / SCENE_H)
}

function useSceneScale() {
  const [scale, setScale] = useState(computeScale)

  useEffect(() => {
    const update = () => setScale(computeScale())
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  return scale
}

export default function App() {
  const scale = useSceneScale()

  useEffect(() => {
    document.title = '四国军棋 · 角色版'
  }, [])

  return (
    <div className="app-viewport">
      <div className="scene-wrap" style={{ width: SCENE_W * scale, height: SCENE_H * scale }}>
        <div className="scene" style={{ transform: `scale(${scale})` }}>
          <div className="rope rope-top" />
          <div className="rope rope-bottom" />
          <TopBar />
          <ScoreBanner />
          {([0, 1, 2, 3] as Seat[]).map((seat) => (
            <PlayerCard key={seat} seat={seat} />
          ))}
          <Board />
          <StatsPanel />
          <SideActions />
          <StepPanel />
          <ChatPanel />
          <QuickChat />
          <SetupBar />
          <HandoffOverlay />
          <AiController />
          <Modals />
          <Toast />
        </div>
      </div>
    </div>
  )
}
