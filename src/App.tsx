import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AiController } from './components/AiController'
import { BattleResultCard } from './components/BattleResultCard'
import { Board } from './components/Board'
import { ChatPanel } from './components/ChatPanel'
import { DialogueLayer } from './components/DialogueLayer'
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
import { applyVisualSettingsToDocument } from './theme/applyVisualSettings'
import { BOARD_SIZE, SCENE_H, SCENE_W } from './ui/constants'
import {
  DEFAULT_MOBILE_ZOOM,
  MOBILE_ZOOM_QUICK_SCALE,
  centerRatioToScroll,
  pinchZoomScale,
  readMobileZoomState,
  scrollToCenterRatio,
  writeMobileZoomState,
  type MobileZoomState,
} from './ui/mobileZoom.ts'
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

// 移动端棋盘按可用区域等比缩放；支持双指连续缩放、拖动查看，并记忆缩放与视口中心
function MobileBoardStage({
  zoom,
  onZoomChange,
}: {
  zoom: MobileZoomState
  onZoomChange: (next: MobileZoomState) => void
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(0)
  const fitRef = useRef(fit)
  const zoomRef = useRef(zoom)
  const onZoomChangeRef = useRef(onZoomChange)
  const pinchingRef = useRef(false)
  const scrollTimerRef = useRef<number | null>(null)
  useLayoutEffect(() => {
    fitRef.current = fit
    zoomRef.current = zoom
    onZoomChangeRef.current = onZoomChange
  }, [fit, zoom, onZoomChange])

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

  const scale = fit * zoom.scale

  // 缩放、横竖屏切换或刷新恢复时，根据保存的中心比例定位视口
  useLayoutEffect(() => {
    const element = viewportRef.current
    if (!element || fit <= 0) return
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current)
      scrollTimerRef.current = null
    }
    const current = zoomRef.current
    const { scrollLeft, scrollTop } = centerRatioToScroll(
      current.centerX,
      current.centerY,
      element.scrollWidth,
      element.scrollHeight,
      element.clientWidth,
      element.clientHeight,
    )
    element.scrollLeft = scrollLeft
    element.scrollTop = scrollTop
  }, [fit, zoom.scale])

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    let pinch: {
      startScale: number
      startDistance: number
      anchorX: number
      anchorY: number
    } | null = null

    const touchDistance = (touches: TouchList) =>
      Math.hypot(
        touches[0].clientX - touches[1].clientX,
        touches[0].clientY - touches[1].clientY,
      )

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return
      const shell = shellRef.current
      if (!shell || fitRef.current <= 0) return
      const shellRect = shell.getBoundingClientRect()
      if (shellRect.width <= 0 || shellRect.height <= 0) return
      const midX = (event.touches[0].clientX + event.touches[1].clientX) / 2
      const midY = (event.touches[0].clientY + event.touches[1].clientY) / 2
      pinch = {
        startScale: zoomRef.current.scale,
        startDistance: Math.max(1, touchDistance(event.touches)),
        anchorX: (midX - shellRect.left) / shellRect.width,
        anchorY: (midY - shellRect.top) / shellRect.height,
      }
      pinchingRef.current = true
      event.preventDefault()
    }

    const handleTouchMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return
      event.preventDefault()
      const nextScale = pinchZoomScale(
        pinch.startScale,
        pinch.startDistance,
        touchDistance(event.touches),
      )
      const rect = element.getBoundingClientRect()
      const midX = (event.touches[0].clientX + event.touches[1].clientX) / 2
      const midY = (event.touches[0].clientY + event.touches[1].clientY) / 2
      const currentScale = zoomRef.current.scale
      const baseWidth =
        currentScale > 0
          ? element.scrollWidth / currentScale
          : BOARD_SIZE * fitRef.current
      const baseHeight =
        currentScale > 0
          ? element.scrollHeight / currentScale
          : BOARD_SIZE * fitRef.current
      const contentWidth = baseWidth * nextScale
      const contentHeight = baseHeight * nextScale
      const maxScrollX = Math.max(0, contentWidth - element.clientWidth)
      const maxScrollY = Math.max(0, contentHeight - element.clientHeight)
      const scrollLeft = Math.min(
        maxScrollX,
        Math.max(0, pinch.anchorX * contentWidth - (midX - rect.left)),
      )
      const scrollTop = Math.min(
        maxScrollY,
        Math.max(0, pinch.anchorY * contentHeight - (midY - rect.top)),
      )
      const { centerX, centerY } = scrollToCenterRatio(
        scrollLeft,
        scrollTop,
        contentWidth,
        contentHeight,
        element.clientWidth,
        element.clientHeight,
      )
      const current = zoomRef.current
      if (
        Math.abs(current.scale - nextScale) < 0.001 &&
        Math.abs(current.centerX - centerX) < 0.001 &&
        Math.abs(current.centerY - centerY) < 0.001
      ) {
        return
      }
      onZoomChangeRef.current({ scale: nextScale, centerX, centerY })
    }

    const handleTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) {
        pinch = null
        pinchingRef.current = false
      }
    }

    element.addEventListener('touchstart', handleTouchStart, { passive: false })
    element.addEventListener('touchmove', handleTouchMove, { passive: false })
    element.addEventListener('touchend', handleTouchEnd)
    element.addEventListener('touchcancel', handleTouchEnd)
    return () => {
      element.removeEventListener('touchstart', handleTouchStart)
      element.removeEventListener('touchmove', handleTouchMove)
      element.removeEventListener('touchend', handleTouchEnd)
      element.removeEventListener('touchcancel', handleTouchEnd)
    }
  }, [])

  useEffect(
    () => () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current)
        scrollTimerRef.current = null
      }
    },
    [],
  )

  const handleScroll = () => {
    if (pinchingRef.current) return
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current)
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null
      const element = viewportRef.current
      if (!element || pinchingRef.current || fitRef.current <= 0) return
      const { centerX, centerY } = scrollToCenterRatio(
        element.scrollLeft,
        element.scrollTop,
        element.scrollWidth,
        element.scrollHeight,
        element.clientWidth,
        element.clientHeight,
      )
      const current = zoomRef.current
      if (
        Math.abs(current.centerX - centerX) < 0.005 &&
        Math.abs(current.centerY - centerY) < 0.005
      ) {
        return
      }
      onZoomChangeRef.current({ ...current, centerX, centerY })
    }, 120)
  }

  return (
    <div className="board-stage-wrap">
      <div className="board-viewport" ref={viewportRef} onScroll={handleScroll}>
        {fit > 0 && (
          <div
            className="board-shell"
            ref={shellRef}
            style={{ width: BOARD_SIZE * scale, height: BOARD_SIZE * scale }}
          >
            <div
              className="board-scaler"
              style={{ width: BOARD_SIZE, height: BOARD_SIZE, transform: `scale(${scale})` }}
            >
              <Board touchScale={scale} />
            </div>
          </div>
        )}
      </div>
      <div className="mobile-notice-stack">
        <BattleResultCard />
        <DialogueLayer mobile />
      </div>
    </div>
  )
}

export default function App() {
  const scale = useSceneScale()
  const mobile = useIsMobile()
  const stage = useJunqi((state) => state.stage)
  const mode = useJunqi((state) => state.settings.mode)
  const colorBlindAssist = useJunqi((state) => state.settings.colorBlindAssist)
  const animationLevel = useJunqi((state) => state.settings.animationLevel)
  const lowPerformanceMode = useJunqi((state) => state.settings.lowPerformanceMode)
  const theme = useJunqi((state) => state.settings.theme)
  const pieceSkin = useJunqi((state) => state.settings.pieceSkin)
  const materialTexture = useJunqi((state) => state.settings.materialTexture)
  const highContrast = useJunqi((state) => state.settings.highContrast)
  const uiScale = useJunqi((state) => state.settings.uiScale)
  const pieceFontSize = useJunqi((state) => state.settings.pieceFontSize)
  useLayoutEffect(() => {
    applyVisualSettingsToDocument({
      theme,
      pieceSkin,
      materialTexture,
      colorBlindAssist,
      animationLevel,
      lowPerformanceMode,
      highContrast,
      uiScale,
      pieceFontSize,
    })
  }, [
    theme,
    pieceSkin,
    materialTexture,
    colorBlindAssist,
    animationLevel,
    lowPerformanceMode,
    highContrast,
    uiScale,
    pieceFontSize,
  ])
  // 监听系统「减少动态效果」偏好的运行时切换，立即重算 data-animation 等根节点属性
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const apply = () => {
      applyVisualSettingsToDocument({
        theme,
        pieceSkin,
        materialTexture,
        colorBlindAssist,
        animationLevel,
        lowPerformanceMode,
        highContrast,
        uiScale,
        pieceFontSize,
      })
    }
    media.addEventListener?.('change', apply)
    return () => media.removeEventListener?.('change', apply)
  }, [
    theme,
    pieceSkin,
    materialTexture,
    colorBlindAssist,
    animationLevel,
    lowPerformanceMode,
    highContrast,
    uiScale,
    pieceFontSize,
  ])
  const replaying = useJunqi((state) => state.replayIndex !== null)
  const latestChatId = useJunqi((state) =>
    state.chatMessages.length > 0
      ? state.chatMessages[state.chatMessages.length - 1].id
      : 0,
  )
  const chatRoomId = useJunqi((state) => state.roomId)
  const [panel, setPanel] = useState<'none' | 'stats' | 'chat'>('none')
  const [boardZoom, setBoardZoom] = useState<MobileZoomState>(() => readMobileZoomState())
  const boardZoomed = boardZoom.scale > 1.05
  const toggleBoardZoom = () => {
    setBoardZoom((current) =>
      current.scale > 1.05
        ? { ...DEFAULT_MOBILE_ZOOM }
        : {
            scale: MOBILE_ZOOM_QUICK_SCALE,
            centerX: 0.5,
            centerY: 0.5,
          },
    )
  }
  useEffect(() => {
    writeMobileZoomState(boardZoom)
  }, [boardZoom])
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

  // 复盘快捷键：← / → 步进，空格播放 / 暂停；文本输入类控件不拦截，
  // 空格在按钮 / 链接 / 标签页等交互控件上保留原生激活，方向键避让 tablist / slider 等键盘控件
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      const state = useJunqi.getState()
      if (state.stage !== 'end' || state.replayIndex === null || state.modal !== 'none') return
      const target = event.target as HTMLElement | null
      if (target) {
        const tag = target.tagName
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable
        ) {
          return
        }
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (
          target?.closest(
            '[role="tablist"], [role="tab"], [role="slider"], [role="radiogroup"], [role="radio"], [role="listbox"], [role="option"]',
          )
        ) {
          return
        }
        event.preventDefault()
        state.setReplayIndex(state.replayIndex + (event.key === 'ArrowRight' ? 1 : -1))
      } else if (event.key === ' ' || event.code === 'Space') {
        // 聚焦按钮 / 链接 / tab 等交互控件时让 Space 触发控件自身点击，而不是切换自动播放
        if (
          target?.closest(
            'button, a[href], [role="button"], [role="tab"], summary, [role="checkbox"], [role="switch"], [role="radio"], [role="option"], [role="menuitem"]',
          )
        ) {
          return
        }
        event.preventDefault()
        if (event.repeat) return
        state.toggleAutoPlay()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  const showChat = mode === 'online' || replaying
  // 联机房间退出或复盘结束后，聊天面板不再存在，避免留下空抽屉
  const activePanel = panel === 'chat' && !showChat ? 'none' : panel
  // 移动端聊天是抽屉：关闭时统计他人发来的未读消息，在「聊天」按钮上显示
  const unreadChat = useJunqi((state) => {
    if (!mobile || !showChat || activePanel === 'chat') return 0
    return state.chatMessages.filter(
      (message) => message.id > readChatId && message.seat !== state.mySeat,
    ).length
  })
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
          role="main"
          aria-label="四国军棋对局"
          style={mobile ? undefined : { transform: `scale(${scale})` }}
        >
          <h1 className="sr-only">四国军棋</h1>
          <div className="rope rope-top" />
          <div className="rope rope-bottom" />
          <TopBar />
          <ScoreBanner />
          {mobile ? (
            <>
              <div className="player-strip">{playerCards}</div>
              <MobileBoardStage zoom={boardZoom} onZoomChange={setBoardZoom} />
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
                    onClick={toggleBoardZoom}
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
              <BattleResultCard />
              <StatsPanel />
              <SideActions />
              <StepPanel />
              <ChatPanel />
              <QuickChat />
              <DialogueLayer />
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
