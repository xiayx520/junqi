import type { GameState, MoveRecord, Seat, Team } from './types'

export type ReplayEventKind =
  | 'system'
  | 'skip'
  | 'timeout'
  | 'surrender'
  | 'draw'
  | 'eliminate'
  | 'escape'
  | 'forfeit'

// 复盘事件：跳过/超时/投降/逃跑/求和/出局等非走子信息，按复盘步数归档
export interface ReplayEvent {
  id: number
  step: number
  text: string
  kind?: ReplayEventKind
  // null 表示服务端明确标注为无座位的系统事件，旧事件缺省时才回退文本推断
  seat?: Seat | null
}

export const REPLAY_EVENT_KINDS: readonly ReplayEventKind[] = [
  'system',
  'skip',
  'timeout',
  'surrender',
  'draw',
  'eliminate',
  'escape',
  'forfeit',
]

// 单局复盘事件数上限：足够覆盖 5000 帧长复盘的事件与系统日志，同时防止超大事件数组拖垮内存与战报 UI
export const MAX_REPLAY_EVENTS = 10_000

export const isReplayEventKind = (value: unknown): value is ReplayEventKind =>
  typeof value === 'string' && (REPLAY_EVENT_KINDS as readonly string[]).includes(value)

// 按具体文案而非裸关键词识别类型，避免合法昵称（如「求和」「超时」）把跳过 / 投降误分类
const REPLAY_KIND_PATTERNS: readonly (readonly [ReplayEventKind, RegExp])[] = [
  ['skip', /选择跳过|累计跳过达到|跳过累计达到|跳过（\d\/5）|跳过\(\d\/5\)/],
  ['timeout', /超时未行动|累计超时达到|超时累计达到|超时（\d\/5）|超时\(\d\/5\)/],
  ['draw', /请求求和|求和请求|和棋|双方不计分/],
  ['surrender', /投降/],
  ['escape', /逃跑/],
  ['forfeit', /判负/],
  ['eliminate', /出局/],
]

export const inferReplayEventKind = (
  text: string,
  seatNames?: readonly (string | undefined)[],
): ReplayEventKind => {
  const line = text.trim()
  // 有座位名时先剥离句首昵称，只从动作文案判断类型
  const actorSeat = seatNames ? inferReplayEventSeat(line, seatNames) : null
  const actorName = actorSeat !== null ? seatNames?.[actorSeat]?.trim() : ''
  const content =
    actorName && line.startsWith(actorName) ? line.slice(actorName.length).trim() : line
  for (const [kind, pattern] of REPLAY_KIND_PATTERNS) {
    if (pattern.test(content)) return kind
  }
  return 'system'
}

export const inferReplayEventSeat = (
  text: string,
  seatNames: readonly (string | undefined)[],
): Seat | null => {
  const line = text.trim()
  // 长昵称优先，避免「小明」抢先命中「小明明」；昵称必须出现在句首且与后文有明确边界
  const candidates = ([0, 1, 2, 3] as const)
    .map((seat) => ({ seat, name: seatNames[seat]?.trim() ?? '' }))
    .filter((entry) => entry.name.length > 0)
    .sort((a, b) => b.name.length - a.name.length || a.seat - b.seat)
  for (const { seat, name } of candidates) {
    if (!line.startsWith(name)) continue
    const rest = line.slice(name.length)
    if (rest === '' || /^[\s，,。：:（）()、]/.test(rest)) return seat
  }
  return null
}

/** 结构化 seat/kind 优先；旧数据（无字段）回退到改进后的文本推断 */
export const resolveReplayEventKind = (
  event: { text: string; kind?: ReplayEventKind },
  seatNames?: readonly (string | undefined)[],
): ReplayEventKind =>
  isReplayEventKind(event.kind) ? event.kind : inferReplayEventKind(event.text, seatNames)

export const resolveReplayEventSeat = (
  event: { text: string; seat?: Seat | null },
  seatNames: readonly (string | undefined)[],
): Seat | null =>
  event.seat !== undefined
    ? event.seat === null
      ? null
      : event.seat
    : inferReplayEventSeat(event.text, seatNames)

export type ReplayKeyEventType = 'capture' | 'reveal' | 'eliminate' | 'flag'
export type ReplayKeyEventIndex = Record<ReplayKeyEventType, number[]>

export const REPLAY_KEY_EVENT_TYPES: readonly ReplayKeyEventType[] = [
  'capture',
  'reveal',
  'eliminate',
  'flag',
]

export const REPLAY_KEY_EVENT_LABELS: Record<ReplayKeyEventType, string> = {
  capture: '吃子',
  reveal: '亮旗',
  eliminate: '出局',
  flag: '夺旗',
}

const SEATS: readonly Seat[] = [0, 1, 2, 3]

// 跳过 / 超时 / 判负生成的快照会沿用上一条走子记录，只有步号变化才算新走子
const freshRecordAt = (timeline: readonly GameState[], step: number): MoveRecord | null => {
  if (step <= 0 || step >= timeline.length) return null
  const record = timeline[step]?.record ?? null
  if (!record) return null
  const previous = timeline[step - 1]?.record ?? null
  if (previous && previous.index === record.index) return null
  return record
}

const isFlagRecord = (record: MoveRecord | null): boolean =>
  Boolean(
    record &&
      (record.outcome === 'flagCaptured' ||
        record.flagDown === true ||
        record.capturedType === 'flag'),
  )

/**
 * 根据时间线相邻快照与走子记录计算四类关键事件所在的步骤。
 * 同一步可以同时属于多类（例如司令阵亡亮旗且被吃）；夺旗 / 军旗被炸毁只计入夺旗，
 * 除非同一步确实触发了司令阵亡或 revealedFlags 由未亮变亮，才同时计入亮旗。
 */
export const buildKeyEventIndex = (timeline: readonly GameState[]): ReplayKeyEventIndex => {
  const index: ReplayKeyEventIndex = {
    capture: [],
    reveal: [],
    eliminate: [],
    flag: [],
  }
  for (let step = 1; step < timeline.length; step += 1) {
    const current = timeline[step]
    const previous = timeline[step - 1]
    if (!current || !previous) continue
    const record = freshRecordAt(timeline, step)

    if (record && record.outcome !== 'move') index.capture.push(step)
    if (isFlagRecord(record)) index.flag.push(step)

    const flagLit = SEATS.some(
      (seat) => current.revealedFlags[seat] && !previous.revealedFlags[seat],
    )
    // 亮旗只由司令阵亡或军旗公开状态变化触发，不能把夺旗 / 军旗被炸毁混入亮旗
    if (record?.commanderDown || flagLit) index.reveal.push(step)

    const eliminated = SEATS.some(
      (seat) => current.eliminated[seat] && !previous.eliminated[seat],
    )
    if (eliminated) index.eliminate.push(step)
  }
  return index
}

/**
 * 循环查找上一处关键事件：
 * - 当前步之前有目标就取最近一处；
 * - 已位于第一处（或第一处之后没有更早目标）时回到最后一处；
 * - 还在第一处之前（例如第 0 步）时没有上一处。
 */
export const findPrevKeyStep = (steps: readonly number[], current: number): number | null => {
  if (steps.length === 0) return null
  let target: number | null = null
  for (const step of steps) {
    if (step < current) target = step
    else break
  }
  if (target !== null) return target
  return current >= steps[0] ? steps[steps.length - 1] : null
}

/**
 * 循环查找下一处关键事件：
 * - 当前步之后有目标就取最近一处；
 * - 已是最后一处时回到第一处，方便连续点击回到第一次关键事件。
 */
export const findNextKeyStep = (steps: readonly number[], current: number): number | null => {
  if (steps.length === 0) return null
  for (const step of steps) {
    if (step > current) return step
  }
  return steps[0]
}

export const REPLAY_SPEEDS = [0.5, 1, 2, 4] as const
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number]
export const DEFAULT_REPLAY_SPEED: ReplaySpeed = 1
export const REPLAY_BASE_DELAY_MS = 820

export const normalizeReplaySpeed = (value: unknown): ReplaySpeed =>
  typeof value === 'number' && (REPLAY_SPEEDS as readonly number[]).includes(value)
    ? (value as ReplaySpeed)
    : DEFAULT_REPLAY_SPEED

export const replayStepDelay = (speed: ReplaySpeed): number =>
  Math.round(REPLAY_BASE_DELAY_MS / speed)

export type ReplayLogFilter = 'all' | 'captures' | 'system' | 'mine'

export const REPLAY_LOG_FILTERS: readonly { id: ReplayLogFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'captures', label: '吃子' },
  { id: 'system', label: '系统事件' },
  { id: 'mine', label: '我的阵营' },
]

export interface ReplayLogContext {
  viewerSeat: Seat | null
  teams?: GameState['teams']
  playerNames: readonly (string | undefined)[]
}

export interface ReplayRecordEntry {
  type: 'record'
  key: string
  step: number
  record: MoveRecord
}

export interface ReplayEventEntry {
  type: 'event'
  key: string
  step: number
  event: ReplayEvent
}

export type ReplayLogEntry = ReplayRecordEntry | ReplayEventEntry

export const isCombatRecord = (record: MoveRecord): boolean => record.outcome !== 'move'

export const teamForReplaySeat = (seat: Seat, teams?: GameState['teams']): Team =>
  teams?.[seat] ?? (seat % 2 === 0 ? 0 : 1)

/**
 * 生成复盘战报条目：走子记录与事件按步交错，同一步内先走子后系统事件。
 * 终局结算语句不在事件列表里时，由调用方通过 finalOutcome 补在最后一步。
 */
export const buildReplayLogEntries = (
  timeline: readonly GameState[],
  events: readonly ReplayEvent[],
  upToIndex: number,
  finalOutcome?: { text: string; step: number } | null,
): ReplayLogEntry[] => {
  if (timeline.length === 0) return []
  const lastStep = timeline.length - 1
  const maxStep = Math.max(0, Math.min(upToIndex, lastStep))
  const eventsByStep = new Map<number, ReplayEvent[]>()
  for (const event of events) {
    const text = event.text?.trim()
    if (!text || event.step > maxStep) continue
    const step = Math.max(0, Math.min(Math.round(event.step), lastStep))
    const list = eventsByStep.get(step)
    if (list) list.push({ ...event, text })
    else eventsByStep.set(step, [{ ...event, text }])
  }
  const entries: ReplayLogEntry[] = []
  const emitted = new Set<number>()
  let eventCounter = 0
  for (let step = 0; step <= maxStep; step += 1) {
    const record = timeline[step]?.record
    if (record && !emitted.has(record.index)) {
      emitted.add(record.index)
      entries.push({
        type: 'record',
        key: `rec-${record.index}-${record.pieceId}`,
        step,
        record,
      })
    }
    for (const event of eventsByStep.get(step) ?? []) {
      eventCounter += 1
      entries.push({
        type: 'event',
        key: `evt-${event.id}-${eventCounter}`,
        step,
        event,
      })
    }
  }
  if (finalOutcome && maxStep >= lastStep) {
    const text = finalOutcome.text.trim()
    const duplicated =
      entries.some((entry) => entry.type === 'event' && entry.event.text === text)
    if (text && !duplicated) {
      entries.push({
        type: 'event',
        key: 'evt-final-outcome',
        step: lastStep,
        event: { id: -1, step: lastStep, text, kind: 'system' },
      })
    }
  }
  return entries
}

export const recordMatchesReplayFilter = (
  record: MoveRecord,
  filter: ReplayLogFilter,
  context: ReplayLogContext,
): boolean => {
  if (filter === 'all') return true
  if (filter === 'captures') return isCombatRecord(record)
  if (filter === 'system') return false
  if (context.viewerSeat === null) return false
  const myTeam = teamForReplaySeat(context.viewerSeat, context.teams)
  if (teamForReplaySeat(record.seat, context.teams) === myTeam) return true
  return (
    record.capturedOwner !== null &&
    teamForReplaySeat(record.capturedOwner, context.teams) === myTeam
  )
}

export const systemEventMatchesReplayFilter = (
  event: Pick<ReplayEvent, 'text' | 'seat'>,
  filter: ReplayLogFilter,
  context: ReplayLogContext,
): boolean => {
  if (filter === 'all' || filter === 'system') return true
  if (filter === 'captures') return false
  if (context.viewerSeat === null) return false
  const seat = resolveReplayEventSeat(event, context.playerNames)
  if (seat === null) return true
  return teamForReplaySeat(seat, context.teams) === teamForReplaySeat(context.viewerSeat, context.teams)
}

export const filterReplayLogEntries = (
  entries: readonly ReplayLogEntry[],
  filter: ReplayLogFilter,
  context: ReplayLogContext,
): ReplayLogEntry[] => {
  if (filter === 'all') return [...entries]
  if (filter === 'captures') {
    return entries.filter(
      (entry) => entry.type === 'record' && recordMatchesReplayFilter(entry.record, filter, context),
    )
  }
  if (filter === 'system') return entries.filter((entry) => entry.type === 'event')
  return entries.filter((entry) =>
    entry.type === 'record'
      ? recordMatchesReplayFilter(entry.record, filter, context)
      : systemEventMatchesReplayFilter(entry.event, filter, context),
  )
}