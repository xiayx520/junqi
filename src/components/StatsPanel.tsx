import { useEffect, useRef } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { gameCoins, levelForScore, winRate } from '../game/levels'
import type { MoveRecord } from '../game/types'
import { describeRecord } from '../game/view'
import { useJunqi, type ReplayEvent } from '../store/gameStore'
import { Avatar } from './Avatar'

type LogEntry =
  | { kind: 'record'; key: string; record: MoveRecord }
  | { kind: 'event'; key: string; event: ReplayEvent }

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
  const publicOnly =
    state.settings.mode === 'online' &&
    state.mySeat === null &&
    state.stage === 'play' &&
    state.replayIndex === null &&
    state.game?.winner == null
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
  // 复盘时把跳过/超时/投降/逃跑/求和等事件按步与走子记录交错展示；
  // 旧复盘文件没有事件数据时退回只展示走子记录
  const replayEntries: LogEntry[] | null =
    state.replayIndex !== null && state.replayEvents.length > 0
      ? (() => {
          const eventsByStep = new Map<number, ReplayEvent[]>()
          for (const event of state.replayEvents) {
            if (event.step > displayIndex) continue
            const list = eventsByStep.get(event.step)
            if (list) list.push(event)
            else eventsByStep.set(event.step, [event])
          }
          const entries: LogEntry[] = []
          const emitted = new Set<number>()
          for (let step = 0; step <= displayIndex; step += 1) {
            const record = state.timeline[step]?.record
            if (record && !emitted.has(record.index)) {
              emitted.add(record.index)
              entries.push({
                kind: 'record',
                key: `rec-${record.index}-${record.pieceId}`,
                record,
              })
            }
            for (const event of eventsByStep.get(step) ?? []) {
              entries.push({ kind: 'event', key: `evt-${event.id}`, event })
            }
          }
          // 复盘事件里没有终局结果，走到最后一步时补上系统战报中的结算语句
          if (displayIndex >= state.timeline.length - 1 && state.stage === 'end') {
            const outcome = [...state.systemLogs]
              .reverse()
              .find(
                (line) =>
                  line.includes('本局和棋') ||
                  line.includes('判和棋') ||
                  line.includes('一方获胜'),
              )
            const duplicated =
              outcome !== undefined &&
              entries.some((entry) => entry.kind === 'event' && entry.event.text === outcome)
            if (outcome !== undefined && !duplicated) {
              entries.push({
                kind: 'event',
                key: 'evt-final-outcome',
                event: { id: -1, step: displayIndex, text: outcome },
              })
            }
          }
          return entries
        })()
      : null
  const logRef = useRef<HTMLDivElement>(null)
  const onlineWaiting = state.settings.mode === 'online' && state.roomId === null

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [records.length, displayIndex, state.systemLogs.length, state.replayEvents.length])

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
        {replayEntries ? (
          <>
            {replayEntries.map((entry) =>
              entry.kind === 'record' ? (
                <div className="log-line" key={entry.key}>
                  <span className="log-bullet">·</span>
                  {describeRecord(entry.record, viewer, state.settings.visibility, names, {
                    eliminated: state.game?.eliminated,
                    teams: state.game?.teams,
                    publicOnly,
                  })}
                </div>
              ) : (
                <div className="log-line system" key={entry.key}>
                  <span className="log-bullet">◆</span>
                  {entry.event.text}
                </div>
              ),
            )}
            {replayEntries.length === 0 && <div className="log-line muted">等待行棋……</div>}
          </>
        ) : (
          <>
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
                  publicOnly,
                })}
              </div>
            ))}
            {records.length === 0 && state.stage !== 'setup' && (
              <div className="log-line muted">等待行棋……</div>
            )}
          </>
        )}
      </div>
      <div className="panel-gem">▲</div>
    </div>
  )
}
