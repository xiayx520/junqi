import { memo, useEffect, useRef, useState } from 'react'
import {
  graphemeLength,
  MAX_COMMENT_LENGTH,
  maxLengthForGraphemes,
  truncateGrapheme,
} from '../lib/text'
import { useJunqi } from '../store/gameStore'
import { isCompositionEnter } from '../ui/keyboard'

// 联机时展示房间聊天；复盘时额外提供逐步评论，本地模式只在复盘时显示评论
export const ChatPanel = memo(function ChatPanel() {
  const online = useJunqi((state) => state.settings.mode === 'online')
  const replayIndex = useJunqi((state) => state.replayIndex)
  const timelineLength = useJunqi((state) => state.timeline.length)
  const chatMessages = useJunqi((state) => state.chatMessages)
  const displayIndex = replayIndex ?? Math.max(0, timelineLength - 1)
  const comment = useJunqi((state) => state.comments[displayIndex] ?? '')
  const sendChat = useJunqi((state) => state.sendChat)
  const addComment = useJunqi((state) => state.addComment)
  const replaying = replayIndex !== null
  const [tab, setTab] = useState<'chat' | 'comment'>('chat')
  const [text, setText] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [chatMessages.length, replaying, tab])

  if (!online && !replaying) return null
  const activeTab = !online ? 'comment' : replaying && tab === 'comment' ? 'comment' : 'chat'

  const submit = () => {
    const value = text.trim()
    if (!value) return
    sendChat(value)
    setText('')
  }

  return (
    <div className={`comment-box${online ? ' chat-panel with-tabs' : ''}`}>
      {online && (
        <div className="chat-tabs">
          <button
            type="button"
            className={`chat-tab ${activeTab === 'chat' ? 'active' : ''}`}
            onClick={() => setTab('chat')}
          >
            聊天
          </button>
          {replaying ? (
            <button
              type="button"
              className={`chat-tab ${activeTab === 'comment' ? 'active' : ''}`}
              onClick={() => setTab('comment')}
            >
              第 {displayIndex} 步评论
            </button>
          ) : (
            <span className="chat-tab-hint">复盘时可写评论</span>
          )}
        </div>
      )}

      {activeTab === 'chat' ? (
        <>
          {!online && <div className="comment-badge">聊天</div>}
          <div className="chat-list" ref={listRef}>
            {chatMessages.length === 0 && (
              <div className="chat-empty">暂无聊天，和房间里的棋友聊聊吧</div>
            )}
            {chatMessages.map((message) => (
              <div className="chat-line" key={message.id}>
                <span
                  className={`chat-name ${
                    message.seat === null ? 'spectator' : `seat-${message.seat}`
                  }`}
                >
                  {message.name}
                  {message.seat === null ? '（旁观）' : ''}
                </span>
                <span className="chat-text">{message.text}</span>
              </div>
            ))}
          </div>
          <div className="chat-input">
            <input
              value={text}
              maxLength={maxLengthForGraphemes(MAX_COMMENT_LENGTH)}
              placeholder="输入聊天内容，回车发送"
              onChange={(event) =>
                setText(truncateGrapheme(event.target.value, MAX_COMMENT_LENGTH))
              }
              onKeyDown={(event) => {
                if (isCompositionEnter(event)) return
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submit()
                }
              }}
            />
            <button type="button" className="btn btn-mini btn-gold" onClick={submit}>
              发送
            </button>
          </div>
        </>
      ) : (
        <>
          {!online && <div className="comment-badge">第 {displayIndex} 步</div>}
          <textarea
            value={comment}
            onChange={(event) => addComment(displayIndex, event.target.value)}
            placeholder="您可以在这里写下对该步棋的评论！"
            maxLength={maxLengthForGraphemes(MAX_COMMENT_LENGTH)}
            spellCheck={false}
          />
          <div className="comment-count">
            {graphemeLength(comment)} / {MAX_COMMENT_LENGTH}
          </div>
        </>
      )}
    </div>
  )
})