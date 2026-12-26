import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { deriveSeatEmotions } from '../game/emotions'
import { gameCoins, levelForScore, winRate } from '../game/levels'
import type { MoveRecord } from '../game/types'
import { describeRecord } from '../game/view'
import { useJunqi, type ReplayEvent } from '../store/gameStore'
import { Avatar } from './Avatar'

type LogEntry =
  | { kind: 'record'; key: string; record: MoveRecord }
  | { kind: 'event'; key: string; event: ReplayEvent }

export const StatsPanel = memo(function StatsPanel() {
  const profiles = useJunqi((state) => state.profiles)
  const perspective = useJunqi((state) => state.perspective)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const timeline = useJunqi((state) => state.timeline)
  const stage = useJunqi((state) => state.stage)
  const setupSeat = useJunqi((state) => state.setupSeat)
  const mode = useJunqi((state) => state.settings.mode)
  const visibility = useJunqi((state) => state.settings.visibility)
  const avatarAnimate = useJunqi((state) => state.settings.avatarAnimate)
  const animationLevel = useJunqi((state) => state.settings.animationLevel)
  const lowPerformanceMode = useJunqi((state) => state.settings.lowPerformanceMode)
  const mySeat = useJunqi((state) => state.mySeat)
  const game = useJunqi((state) => state.game)
  const handoff = useJunqi((state) => state.handoff)
  const hasWinner = game?.winner != null
  const turn = game?.turn ?? null
  const eliminated = game?.eliminated
  const teams = game?.teams
  const systemLogs = useJunqi((state) => state.systemLogs)
  const replayEvents = useJunqi((state) => state.replayEvents)
  const roomId = useJunqi((state) => state.roomId)

  const profile = profiles.find((item) => item.seat === perspective) ?? profiles[0]
  const displayIndex = replayIndex ?? Math.max(0, timeline.length - 1)
  const viewer =
    stage === 'setup'
      ? setupSeat
      : replayIndex !== null || stage === 'end' || hasWinner
        ? null
        : mode === 'ai'
          ? HUMAN_SEAT
          : mode === 'online'
            ? mySeat
            : turn
  const names = useMemo(() => profiles.map((item) => item.name), [profiles])
  const publicOnly =
    mode === 'online' &&
    mySeat === null &&
    stage === 'play' &&
    replayIndex === null &&
    !hasWinner
  const seatEmotion = deriveSeatEmotions({
    stage,
    game,
    handoff,
    replayIndex,
    viewerSeat: viewer,
    visibility,
    eliminated,
    teams,
    lastMoveRecord: game?.record ?? null,
    publicOnly,
  })[profile.seat]
  const proudKey = seatEmotion.proudKey
  const [proudWindow, setProudWindow] = useState<{ key: string | null; active: boolean }>({
    key: null,
    active: false,
  })
  if (proudWindow.key !== proudKey) {
    setProudWindow({ key: proudKey, active: proudKey !== null })
  }
  useEffect(() => {
    if (!proudKey) return
    const timer = window.setTimeout(() => {
      setProudWindow((current) =>
        current.key === proudKey ? { key: current.key, active: false } : current,
      )
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [proudKey])
  const emotion =
    seatEmotion.emotion === 'proud' && proudKey
      ? proudWindow.key === proudKey && proudWindow.active
        ? 'proud'
        : seatEmotion.baseEmotion
      : seatEmotion.emotion
  const avatarMotion = avatarAnimate && animationLevel !== 'reduced' && !lowPerformanceMode
  // 复盘时间线里超时、投降等非走子状态可能沿用上一步的 record，按步号去重后再展示
  const records = useMemo(() => {
    const seenRecords = new Set<number>()
    return timeline
      .slice(1, displayIndex + 1)
      .map((snapshot) => snapshot.record)
      .filter((record): record is NonNullable<typeof record> => {
        if (!record || seenRecords.has(record.index)) return false
        seenRecords.add(record.index)
        return true
      })
  }, [timeline, displayIndex])
  // 复盘时把跳过/超时/投降/逃跑/求和等事件按步与走子记录交错展示；
  // 旧复盘文件没有事件数据时退回只展示走子记录
  const replayEntries: LogEntry[] | null = useMemo(() => {
    if (replayIndex === null || replayEvents.length === 0) return null
    const eventsByStep = new Map<number, ReplayEvent[]>()
    for (const event of replayEvents) {
      if (event.step > displayIndex) continue
      const list = eventsByStep.get(event.step)
      if (list) list.push(event)
      else eventsByStep.set(event.step, [event])
    }
    const entries: LogEntry[] = []
    const emitted = new Set<number>()
    for (let step = 0; step <= displayIndex; step += 1) {
      const record = timeline[step]?.record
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
    if (displayIndex >= timeline.length - 1 && stage === 'end') {
      const outcome = [...systemLogs]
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
  }, [replayIndex, replayEvents, displayIndex, timeline, stage, systemLogs])
  const logRef = useRef<HTMLDivElement>(null)
  const onlineWaiting = mode === 'online' && roomId === null

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [records.length, displayIndex, systemLogs.length, replayEvents.length])

  return (
    <div className="stats-panel">
      <div className="panel-strip">对局信息</div>
      <div className="info-body">
        {onlineWaiting ? (
          <div className="info-waiting">等待加入联机房间</div>
        ) : (
          <>
            <div className="info-avatar">
              <Avatar variant={profile.avatar} emotion={emotion} animate={avatarMotion} />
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
        <span className="log-count">{replayIndex === null ? '实时' : `复盘 ${displayIndex}`}</span>
      </div>
      <div className="log-body" ref={logRef}>
        {replayEntries ? (
          <>
            {replayEntries.map((entry) =>
              entry.kind === 'record' ? (
                <div className="log-line" key={entry.key}>
                  <span className="log-bullet">·</span>
                  {describeRecord(entry.record, viewer, visibility, names, {
                    eliminated,
                    teams,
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
            {systemLogs.map((line, index) => (
              <div className="log-line system" key={`sys-${index}`}>
                <span className="log-bullet">◆</span>
                {line}
              </div>
            ))}
            {records.map((record) => (
              <div className="log-line" key={`rec-${record.index}-${record.pieceId}`}>
                <span className="log-bullet">·</span>
                {describeRecord(record, viewer, visibility, names, {
                  eliminated,
                  teams,
                  publicOnly,
                })}
              </div>
            ))}
            {records.length === 0 && stage !== 'setup' && (
              <div className="log-line muted">等待行棋……</div>
            )}
          </>
        )}
      </div>
      <div className="panel-gem">▲</div>
    </div>
  )
})