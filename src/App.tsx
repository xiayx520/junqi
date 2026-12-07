import { useEffect, useRef, useState } from 'react'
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
import { useJunqi } from './store/gameStore'
import { BOARD_SIZE, SCENE_H, SCENE_W } from './ui/constants'
import { useIsMobile } from './ui/responsive.ts'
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

// 移动端棋盘按可用区域等比缩放；点按放大后放入可滚动视口，方便精确落子
function MobileBoardStage({ zoomed }: { zoomed: boolean }) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(0)

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const update = () => {
      const rect = element.getBoundingClientRect()
      const size = Math.min(rect.width, rect.height)
      setFit(size > 0 ? Math.max(0.18, (size - 4) / BOARD_SIZE) : 0)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const scale = fit * (zoomed ? 1.8 : 1)

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    if (!zoomed) {
      element.scrollTo({ left: 0, top: 0 })
      return
    }
    const frame = requestAnimationFrame(() => {
      element.scrollLeft = Math.max(0, (element.scrollWidth - element.clientWidth) / 2)
      element.scrollTop = Math.max(0, (element.scrollHeight - element.clientHeight) / 2)
    })
    return () => cancelAnimationFrame(frame)
  }, [zoomed, fit])

  return (
    <div className="board-stage-wrap">
      <div className="board-viewport" ref={viewportRef}>
        {fit > 0 && (
          <div
            className="board-shell"
            style={{ width: BOARD_SIZE * scale, height: BOARD_SIZE * scale }}
          >
            <div
              className="board-scaler"
              style={{ width: BOARD_SIZE, height: BOARD_SIZE, transform: `scale(${scale})` }}
            >
              <Board />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default function App() {
  const scale = useSceneScale()
  const mobile = useIsMobile()
  const stage = useJunqi((state) => state.stage)
  const mode = useJunqi((state) => state.settings.mode)
  const replaying = useJunqi((state) => state.replayIndex !== null)
  const chatMessages = useJunqi((state) => state.chatMessages)
  const chatRoomId = useJunqi((state) => state.roomId)
  const mySeat = useJunqi((state) => state.mySeat)
  const [panel, setPanel] = useState<'none' | 'stats' | 'chat'>('none')
  const [boardZoomed, setBoardZoomed] = useState(false)
  const latestChatId = chatMessages.length > 0 ? chatMessages[chatMessages.length - 1].id : 0
  const [chatRead, setChatRead] = useState<{ roomId: string | null; readId: number }>({
    roomId: chatRoomId,
    readId: 0,
  })
  if (chatRead.roomId !== chatRoomId) {
    // 进入新房间或退出时把当时已有的聊天视为已读，只统计之后收到的新消息
    setChatRead({ roomId: chatRoomId, readId: latestChatId })
  }
  const readChatId = chatRead.roomId === chatRoomId ? chatRead.readId : latestChatId
  const markChatRead = () => setChatRead({ roomId: chatRoomId, readId: latestChatId })

  useEffect(() => {
    document.title = '四国军棋 · 角色版'
  }, [])

  const showChat = mode === 'online' || replaying
  // 联机房间退出或复盘结束后，聊天面板不再存在，避免留下空抽屉
  const activePanel = panel === 'chat' && !showChat ? 'none' : panel
  // 移动端聊天是抽屉：关闭时统计他人发来的未读消息，在「聊天」按钮上显示
  const unreadChat =
    mobile && showChat && activePanel !== 'chat'
      ? chatMessages.filter((message) => message.id > readChatId && message.seat !== mySeat)
          .length
      : 0
  const closePanel = () => {
    if (activePanel === 'chat') markChatRead()
    setPanel('none')
  }
  const togglePanel = (next: 'stats' | 'chat') => {
    if (activePanel === 'chat') markChatRead()
    setPanel((current) => (current === next ? 'none' : next))
  }
  const playerCards = ([0, 1, 2, 3] as Seat[]).map((seat) => (
    <PlayerCard key={seat} seat={seat} />
  ))
  const sceneClass = [
    'scene',
    mobile ? 'mobile' : '',
    stage === 'end' ? 'stage-end' : '',
    mobile && activePanel === 'stats' ? 'show-stats' : '',
    mobile && activePanel === 'chat' ? 'show-chat' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className={`app-viewport${mobile ? ' mobile' : ''}`}>
      <div
        className="scene-wrap"
        style={mobile ? undefined : { width: SCENE_W * scale, height: SCENE_H * scale }}
      >
        <div
          className={sceneClass}
          style={mobile ? undefined : { transform: `scale(${scale})` }}
        >
          <div className="rope rope-top" />
          <div className="rope rope-bottom" />
          <TopBar />
          <ScoreBanner />
          {mobile ? (
            <>
              <div className="player-strip">{playerCards}</div>
              <MobileBoardStage zoomed={boardZoomed} />
              <div className="mobile-footer">
                <SetupBar />
                {stage === 'end' && <StepPanel />}
                <SideActions />
                <div className="mobile-tools">
                  <QuickChat />
                  <button
                    type="button"
                    className={`mobile-tool${activePanel === 'stats' ? ' is-on' : ''}`}
                    onClick={() => togglePanel('stats')}
                  >
                    战报
                  </button>
                  {showChat && (
                    <button
                      type="button"
                      className={`mobile-tool${activePanel === 'chat' ? ' is-on' : ''}${
                        unreadChat > 0 ? ' has-unread' : ''
                      }`}
                      onClick={() => togglePanel('chat')}
                    >
                      {mode === 'online' ? '聊天' : '评论'}
                      {unreadChat > 0 && (
                        <span className="mobile-tool-badge">
                          {unreadChat > 99 ? '99+' : unreadChat}
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`mobile-tool${boardZoomed ? ' is-on' : ''}`}
                    onClick={() => setBoardZoomed((value) => !value)}
                  >
                    {boardZoomed ? '还原棋盘' : '放大棋盘'}
                  </button>
                </div>
              </div>
              <StatsPanel />
              <ChatPanel />
              <HandoffOverlay />
              <AiController />
              <Modals />
              <Toast />
              {activePanel !== 'none' && (
                <>
                  <div className="mobile-sheet-backdrop" onClick={closePanel} />
                  <button
                    type="button"
                    className="mobile-sheet-close"
                    aria-label="关闭面板"
                    onClick={closePanel}
                  >
                    ×
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              {playerCards}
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
            </>
          )}
        </div>
      </div>
    </div>
  )
}
