import { useEffect, useRef, useState } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { useJunqi } from '../store/gameStore'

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

export function QuickChat() {
  const state = useJunqi()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  // 联机进入房间后即可使用；本地热座 / 单机仍只在对局中显示
  const onlineRoom = state.settings.mode === 'online' && state.roomId !== null
  const localPlay =
    state.stage === 'play' &&
    state.replayIndex === null &&
    !state.handoff &&
    state.game?.winner == null
  const visible = onlineRoom || localPlay

  useEffect(() => {
    if (!open) return
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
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

  const send = (text: string) => {
    if (state.settings.mode === 'online') {
      if (state.roomId) state.sendChat(text)
    } else {
      const localSeat = state.settings.mode === 'ai' ? HUMAN_SEAT : state.game?.turn
      const name =
        localSeat === undefined || localSeat === null
          ? null
          : state.profiles.find((profile) => profile.seat === localSeat)?.name
      state.showToast(name ? `${name}：${text}` : text)
    }
    setOpen(false)
  }

  return (
    <div className="quick-chat" ref={rootRef}>
      <button
        type="button"
        className={`quick-chat-toggle ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <span className="quick-chat-icon">💬</span>
        快捷表情
      </button>
      {open && (
        <div className="quick-chat-panel" role="dialog" aria-label="快捷表情">
          <div className="quick-chat-head">
            <span>快捷表情</span>
            <button
              type="button"
              className="quick-chat-close"
              onClick={() => setOpen(false)}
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
}
