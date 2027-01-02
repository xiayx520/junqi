import { memo, useEffect, useRef, useState } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { useJunqi } from '../store/gameStore'
import { isCompositionKey } from '../ui/keyboard'

const QUICK_EMOTES = ['👍', '👏', '😄', '😅', '🤝', '👋']

// 快捷短语内容来自 QQ 游戏四国军棋的常用语列表
const QUICK_PHRASES = [
  '大家好，很高兴见到各位！',
  '快点吧，我等到花儿也谢了。',
  '你的牌打得太好了！',
  '我们交个朋友吧，能告诉我你的联系方式吗？',
  '各位，真不好意思，我要离开一会。',
  '又断线了，网络怎么这么差啊！',
  '不要吵了，有什么好吵的，专心玩游戏吧！',
  '你是MM，还是GG？',
  '下次再玩吧，我要走了。',
  '再见了，我会想念大家的。',
  '和你合作真是太愉快啦。',
]

export const QuickChat = memo(function QuickChat() {
  const mode = useJunqi((state) => state.settings.mode)
  const roomId = useJunqi((state) => state.roomId)
  const stage = useJunqi((state) => state.stage)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const handoffActive = useJunqi((state) => state.handoff !== null)
  const gameLive = useJunqi((state) => state.game?.winner == null)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // 联机进入房间后即可使用；本地热座 / 单机仍只在对局中显示
  const onlineRoom = mode === 'online' && roomId !== null
  const localPlay =
    stage === 'play' &&
    replayIndex === null &&
    !handoffActive &&
    gameLive
  const visible = onlineRoom || localPlay

  useEffect(() => {
    if (!open) return
    // 打开浮层时把焦点移入对话框，符合 dialog 焦点管理约定
    panelRef.current?.focus()
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isCompositionKey(event)) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
      setOpen(false)
      // 关闭后焦点回到触发按钮，避免丢失到 body
      toggleRef.current?.focus()
    }
    window.addEventListener('pointerdown', closeOnOutside)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('pointerdown', closeOnOutside)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  // 隐藏时收起面板：按 visible 变化在渲染期重置，避免在 effect 中同步 setState
  const [lastVisible, setLastVisible] = useState(visible)
  if (lastVisible !== visible) {
    setLastVisible(visible)
    if (!visible) setOpen(false)
  }

  if (!visible) return null

  const closePanel = () => {
    setOpen(false)
    // 关闭后焦点回到触发按钮，避免丢失到 body
    toggleRef.current?.focus()
  }

  const send = (text: string) => {
    const current = useJunqi.getState()
    if (current.settings.mode === 'online') {
      if (current.roomId) current.sendChat(text)
    } else {
      const localSeat = current.settings.mode === 'ai' ? HUMAN_SEAT : current.game?.turn
      const name =
        localSeat === undefined || localSeat === null
          ? null
          : current.profiles.find((profile) => profile.seat === localSeat)?.name
      current.showToast(name ? `${name}：${text}` : text)
    }
    closePanel()
  }

  return (
    <div className="quick-chat" ref={rootRef}>
      <button
        type="button"
        ref={toggleRef}
        className={`quick-chat-toggle ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <span className="quick-chat-icon">💬</span>
        快捷表情
      </button>
      {open && (
        <div
          className="quick-chat-panel"
          role="dialog"
          aria-label="快捷表情"
          tabIndex={-1}
          ref={panelRef}
        >
          <div className="quick-chat-head">
            <span>快捷表情</span>
            <button
              type="button"
              className="quick-chat-close"
              onClick={closePanel}
              aria-label="关闭快捷表情"
            >
              ×
            </button>
          </div>
          <div className="quick-emoji-row">
            {QUICK_EMOTES.map((emoji) => (
              <button key={emoji} type="button" onClick={() => send(emoji)}>
                {emoji}
              </button>
            ))}
          </div>
          <div className="quick-phrase-list">
            {QUICK_PHRASES.map((phrase) => (
              <button key={phrase} type="button" onClick={() => send(phrase)}>
                <span className="quick-phrase-dot">◆</span>
                <span>{phrase}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
})
