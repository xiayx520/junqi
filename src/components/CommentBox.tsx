import { useJunqi } from '../store/gameStore'

export function CommentBox() {
  const state = useJunqi()
  const displayIndex = state.replayIndex ?? Math.max(0, state.timeline.length - 1)
  const value = state.comments[displayIndex] ?? ''

  return (
    <div className="comment-box">
      <div className="comment-badge">
        {state.replayIndex !== null ? `第 ${displayIndex} 步` : '对局评论'}
      </div>
      <textarea
        value={value}
        onChange={(event) => state.addComment(displayIndex, event.target.value)}
        placeholder="您可以在这里写下对该步棋的评论！"
        maxLength={200}
        spellCheck={false}
      />
      <div className="comment-count">{value.length} / 200</div>
    </div>
  )
}
