import { memo, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { deriveSeatEmotions } from '../game/emotions'
import { gameCoins, levelForScore, winRate } from '../game/levels'
import {
  buildReplayLogEntries,
  filterReplayLogEntries,
  recordMatchesReplayFilter,
  REPLAY_LOG_FILTERS,
  systemEventMatchesReplayFilter,
  type ReplayLogContext,
  type ReplayLogFilter,
} from '../game/replayAnalysis'
import { describeRecord } from '../game/view'
import { useJunqi } from '../store/gameStore'
import { Avatar } from './Avatar'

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
  const setReplayIndex = useJunqi((state) => state.setReplayIndex)
  const hasWinner = game?.winner != null
  const turn = game?.turn ?? null
  const eliminated = game?.eliminated
  const teams = game?.teams
  const systemLogs = useJunqi((state) => state.systemLogs)
  const replayEvents = useJunqi((state) => state.replayEvents)
  const roomId = useJunqi((state) => state.roomId)
  const replayPlayerNames = useJunqi((state) => state.replayPlayerNames)
  const [filter, setFilter] = useState<ReplayLogFilter>('all')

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
  const names = useMemo(
    () =>
      [0, 1, 2, 3].map((seat) => {
        const replayName = replayPlayerNames?.[seat]?.trim()
        if (replayName) return replayName
        const localName = profiles.find((item) => item.seat === seat)?.name.trim()
        return localName || '未知玩家'
      }),
    [profiles, replayPlayerNames],
  )
  // “我的阵营”筛选的视角座位：单机为人类座位，联机为本人座位，热座 / 复盘为当前视角
  const filterViewerSeat =
    mode === 'ai' ? HUMAN_SEAT : mode === 'online' ? mySeat : perspective
  const filterContext = useMemo<ReplayLogContext>(
    () => ({ viewerSeat: filterViewerSeat, teams, playerNames: names }),
    [filterViewerSeat, teams, names],
  )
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
  // 复盘战报：走子与事件按步交错，终局结算语句补在最后一步
  const replayEntries = useMemo(() => {
    if (replayIndex === null) return null
    let finalOutcome: { text: string; step: number } | null = null
    if (displayIndex >= timeline.length - 1 && stage === 'end') {
      const outcome = [...systemLogs]
        .reverse()
        .find(
          (line) =>
            line.includes('本局和棋') ||
            line.includes('判和棋') ||
            line.includes('一方获胜'),
        )
      if (outcome !== undefined) finalOutcome = { text: outcome, step: displayIndex }
    }
    return buildReplayLogEntries(timeline, replayEvents, displayIndex, finalOutcome)
  }, [replayIndex, replayEvents, displayIndex, timeline, stage, systemLogs])
  const filteredReplayEntries = useMemo(
    () => (replayEntries ? filterReplayLogEntries(replayEntries, filter, filterContext) : null),
    [replayEntries, filter, filterContext],
  )
  const liveRecords = useMemo(
    () => records.filter((record) => recordMatchesReplayFilter(record, filter, filterContext)),
    [records, filter, filterContext],
  )
  const liveSystemLogs = useMemo(
    () =>
      systemLogs.filter((line) =>
        systemEventMatchesReplayFilter({ text: line }, filter, filterContext),
      ),
    [systemLogs, filter, filterContext],
  )
  const logRef = useRef<HTMLDivElement>(null)
  const onlineWaiting = mode === 'online' && roomId === null

  useEffect(() => {
    const container = logRef.current
    if (!container) return
    if (replayIndex !== null) {
      const active = container.querySelector<HTMLElement>('.log-line.active')
      if (!active) return
      const containerRect = container.getBoundingClientRect()
      const activeRect = active.getBoundingClientRect()
      if (activeRect.top < containerRect.top) {
        container.scrollTop -= containerRect.top - activeRect.top
      } else if (activeRect.bottom > containerRect.bottom) {
        container.scrollTop += activeRect.bottom - containerRect.bottom
      }
      return
    }
    container.scrollTop = container.scrollHeight
  }, [
    records.length,
    displayIndex,
    systemLogs.length,
    replayEvents.length,
    replayIndex,
    filter,
  ])

  const describe = (record: (typeof records)[number]) =>
    describeRecord(record, viewer, visibility, names, {
      eliminated,
      teams,
      publicOnly,
    })
  // 选中的「我的阵营」被禁用时，Tab 入口落到第一个可用页签，避免 roving tabindex 无可聚焦项
  const tabbableFilter =
    filter === 'mine' && filterViewerSeat === null ? REPLAY_LOG_FILTERS[0].id : filter
  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const buttons = Array.from(
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
    ).filter((button) => !button.disabled)
    const currentIndex = buttons.indexOf(event.currentTarget)
    if (currentIndex < 0) return
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % buttons.length
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + buttons.length) % buttons.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = buttons.length - 1
    if (nextIndex === null) return
    const nextButton = buttons[nextIndex]
    event.preventDefault()
    setFilter(nextButton.dataset.filter as ReplayLogFilter)
    nextButton.focus({ preventScroll: true })
  }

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
      <div className="log-filters" role="tablist" aria-label="战报筛选">
        {REPLAY_LOG_FILTERS.map((item) => (
          <button
            type="button"
            role="tab"
            key={item.id}
            id={`log-filter-tab-${item.id}`}
            className={`log-filter${filter === item.id ? ' active' : ''}`}
            aria-selected={filter === item.id}
            aria-controls="stats-log-panel"
            tabIndex={tabbableFilter === item.id ? 0 : -1}
            data-filter={item.id}
            disabled={item.id === 'mine' && filterViewerSeat === null}
            onKeyDown={handleTabKeyDown}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        className="log-body"
        ref={logRef}
        role="tabpanel"
        id="stats-log-panel"
        aria-labelledby={`log-filter-tab-${filter}`}
      >
        {filteredReplayEntries !== null ? (
          <>
            {filteredReplayEntries.map((entry) =>
              entry.type === 'record' ? (
                <button
                  type="button"
                  className={`log-line log-jump${entry.step === displayIndex ? ' active' : ''}`}
                  key={entry.key}
                  data-step={entry.step}
                  data-log-kind="record"
                  onClick={() => setReplayIndex(entry.step)}
                  title={`跳到第 ${entry.step} 步`}
                >
                  <span className="log-bullet">·</span>
                  {describe(entry.record)}
                </button>
              ) : (
                <button
                  type="button"
                  className={`log-line log-jump system${entry.step === displayIndex ? ' active' : ''}`}
                  key={entry.key}
                  data-step={entry.step}
                  data-log-kind="event"
                  onClick={() => setReplayIndex(entry.step)}
                  title={`跳到第 ${entry.step} 步`}
                >
                  <span className="log-bullet">◆</span>
                  {entry.event.text}
                </button>
              ),
            )}
            {filteredReplayEntries.length === 0 && (
              <div className="log-line muted">
                {filter === 'all' ? '等待行棋……' : '当前筛选暂无战报'}
              </div>
            )}
          </>
        ) : (
          <>
            {liveSystemLogs.map((line, index) => (
              <div className="log-line system" key={`sys-${index}`}>
                <span className="log-bullet">◆</span>
                {line}
              </div>
            ))}
            {liveRecords.map((record) => (
              <div className="log-line" key={`rec-${record.index}-${record.pieceId}`}>
                <span className="log-bullet">·</span>
                {describe(record)}
              </div>
            ))}
            {liveSystemLogs.length === 0 && liveRecords.length === 0 && stage !== 'setup' && (
              <div className="log-line muted">
                {filter === 'all' ? '等待行棋……' : '当前筛选暂无战报'}
              </div>
            )}
          </>
        )}
      </div>
      <div className="panel-gem">▲</div>
    </div>
  )
})