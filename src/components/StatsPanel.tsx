import { useEffect, useRef } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { gameCoins, levelForScore, winRate } from '../game/levels'
import { describeRecord } from '../game/view'
import { useJunqi } from '../store/gameStore'
import { Avatar } from './Avatar'

export function StatsPanel() {
  const state = useJunqi()
  const profile =
    state.profiles.find((item) => item.seat === state.perspective) ?? state.profiles[0]
  const displayIndex = state.replayIndex ?? Math.max(0, state.timeline.length - 1)
  const viewer =
    state.stage === 'setup'
      ? state.setupSeat
      : state.replayIndex !== null || state.stage === 'end' || state.game?.winner != null
        ? null
        : state.settings.mode === 'ai'
          ? HUMAN_SEAT
          : state.settings.mode === 'online'
            ? state.mySeat
            : (state.game?.turn ?? null)
  const names = state.profiles.map((item) => item.name)
  // 复盘时间线里超时、投降等非走子状态可能沿用上一步的 record，按步号去重后再展示
  const seenRecords = new Set<number>()
  const records = state.timeline
    .slice(1, displayIndex + 1)
    .map((snapshot) => snapshot.record)
    .filter((record): record is NonNullable<typeof record> => {
      if (!record || seenRecords.has(record.index)) return false
      seenRecords.add(record.index)
      return true
    })
  const logRef = useRef<HTMLDivElement>(null)
  const onlineWaiting = state.settings.mode === 'online' && state.roomId === null

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [records.length, displayIndex, state.systemLogs.length])

  return (
    <div className="stats-panel">
      <div className="panel-strip">对局信息</div>
      <div className="info-body">
        {onlineWaiting ? (
          <div className="info-waiting">等待加入联机房间</div>
        ) : (
          <>
            <div className="info-avatar">
              <Avatar variant={profile.avatar} />
            </div>
            <div className="info-fields">
              <div>
                <span>昵称：</span>
                <b>{profile.name}</b>
              </div>
              <div>
                <span>级别：</span>
                <b>{levelForScore(profile.score)}</b>
              </div>
              <div>
                <span>游戏币：</span>
                <b>{gameCoins(profile)}</b>
              </div>
              <div>
                <span>积分：</span>
                <b>{profile.score}</b>
              </div>
              <div>
                <span>盘数：</span>
                <b>{profile.games}</b>
              </div>
              <div>
                <span>胜率：</span>
                <b>{winRate(profile)}%</b>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="log-head">
        <span>战报</span>
        <span className="log-count">{state.replayIndex === null ? '实时' : `复盘 ${displayIndex}`}</span>
      </div>
      <div className="log-body" ref={logRef}>
        {state.systemLogs.map((line, index) => (
          <div className="log-line system" key={`sys-${index}`}>
            <span className="log-bullet">◆</span>
            {line}
          </div>
        ))}
        {records.map((record) => (
          <div className="log-line" key={`rec-${record.index}-${record.pieceId}`}>
            <span className="log-bullet">·</span>
            {describeRecord(record, viewer, state.settings.visibility, names, {
              eliminated: state.game?.eliminated,
              teams: state.game?.teams,
            })}
          </div>
        ))}
        {records.length === 0 && state.stage !== 'setup' && (
          <div className="log-line muted">等待行棋……</div>
        )}
      </div>
      <div className="panel-gem">▲</div>
    </div>
  )
}
