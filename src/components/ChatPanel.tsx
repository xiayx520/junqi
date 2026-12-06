import { useEffect, useRef, useState } from 'react'
import { useJunqi } from '../store/gameStore'

// 联机时展示房间聊天；复盘时额外提供逐步评论，本地模式只在复盘时显示评论
export function ChatPanel() {
  const state = useJunqi()
  const online = state.settings.mode === 'online'
  const replaying = state.replayIndex !== null
  const [tab, setTab] = useState<'chat' | 'comment'>('chat')
  const [text, setText] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [state.chatMessages.length, replaying, tab])

  if (!online && !replaying) return null
  const activeTab = !online ? 'comment' : replaying && tab === 'comment' ? 'comment' : 'chat'
  const displayIndex = state.replayIndex ?? Math.max(0, state.timeline.length - 1)
  const comment = state.comments[displayIndex] ?? ''

  const submit = () => {
    const value = text.trim()
    if (!value) return
    state.sendChat(value)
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
            {state.chatMessages.length === 0 && (
              <div className="chat-empty">暂无聊天，和房间里的棋友聊聊吧</div>
            )}
            {state.chatMessages.map((message) => (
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
              maxLength={200}
              placeholder="输入聊天内容，回车发送"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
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
            onChange={(event) => state.addComment(displayIndex, event.target.value)}
            placeholder="您可以在这里写下对该步棋的评论！"
            maxLength={200}
            spellCheck={false}
          />
          <div className="comment-count">{comment.length} / 200</div>
        </>
      )}
    </div>
  )
}
