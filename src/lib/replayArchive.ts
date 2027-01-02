import type { GameState, Seat, Team } from '../game/types.ts'
import { sanitizeGameState } from './autosave.ts'
import {
  inferReplayEventKind,
  isReplayEventKind,
  MAX_REPLAY_EVENTS,
  type ReplayEvent,
} from '../game/replayAnalysis.ts'
import {
  MAX_COMMENT_LENGTH,
  MAX_EVENT_TEXT_LENGTH,
  MAX_PLAYER_NAME_LENGTH,
  MAX_REPLAY_NAME_LENGTH,
  normalizeTimestamp,
  normalizeDisplayName,
  truncateGrapheme,
} from './text.ts'

export const REPLAY_ARCHIVE_KEY = 'junqi.replays.v1'
export const REPLAY_ARCHIVE_LIMIT = 12
export const REPLAY_NAME_MAX_LENGTH = MAX_REPLAY_NAME_LENGTH
// 导入复盘的安全上限：单文件体积与时间线帧数，避免超大文件进入内存 / 撑爆配额
// 8MB 单文件体积防线可覆盖数百帧漂亮打印导出的完整复盘（500 帧约 6.2MB），
// 时间线帧数上限提高到 5000，避免长对局导出文件被帧数硬拒而无法回导
export const MAX_IMPORT_FILE_BYTES = 8 * 1024 * 1024
export const MAX_IMPORT_TIMELINE_FRAMES = 5000

export type ReplayArchiveMode = 'hotseat' | 'ai' | 'online' | 'import'
export type ReplayArchiveWinner = Team | 'draw' | null

export interface ArchivedReplay {
  id: string
  name: string
  createdAt: number
  mode: ReplayArchiveMode
  playerNames: string[]
  moveCount: number
  winner: ReplayArchiveWinner
  favorite: boolean
  rulesVersion: number
  timeline: GameState[]
  events: ReplayEvent[]
  comments: Record<number, string>
  perspective: Seat
  // 同一场实时对局的实例标识，用于防止结算快照重复写入
  instanceId?: string
}

export interface ArchivedReplayInput {
  name?: string
  createdAt?: number
  mode: ReplayArchiveMode
  playerNames: readonly string[]
  moveCount: number
  winner: ReplayArchiveWinner
  favorite?: boolean
  rulesVersion: number
  timeline: readonly GameState[]
  events: readonly ReplayEvent[]
  comments?: Record<number, string>
  perspective: Seat
  instanceId?: string
}

const MODE_LABELS: Record<ReplayArchiveMode, string> = {
  hotseat: '本地四人',
  ai: '单机对战',
  online: '联机对战',
  import: '导入复盘',
}

const MODES: readonly ReplayArchiveMode[] = ['hotseat', 'ai', 'online', 'import']

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isSeat = (value: unknown): value is Seat =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3

export const replayModeLabel = (mode: ReplayArchiveMode): string => MODE_LABELS[mode]

const pad2 = (value: number) => String(value).padStart(2, '0')

export const defaultReplayName = (
  createdAt: number,
  mode: ReplayArchiveMode = 'hotseat',
): string => {
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) return '未命名对局'
  return `${MODE_LABELS[mode]} · ${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}`
}

export const normalizeReplayName = (name: string, fallback = '未命名对局'): string =>
  normalizeDisplayName(name, MAX_REPLAY_NAME_LENGTH, fallback)

export const nextReplayId = (
  existing: readonly ArchivedReplay[],
  now: number,
  prefix = 'r',
): string => {
  const ids = new Set(existing.map((item) => item.id))
  const base = `${prefix}-${Math.max(0, Math.round(now)).toString(36)}`
  if (!ids.has(base)) return base
  let suffix = 2
  while (ids.has(`${base}-${suffix}`)) suffix += 1
  return `${base}-${suffix}`
}

export const normalizeArchiveWinner = (value: unknown): ReplayArchiveWinner =>
  value === 'draw' || value === 0 || value === 1 ? value : null

export const normalizeReplayComments = (
  raw: unknown,
  maxStep?: number,
): Record<number, string> => {
  const comments: Record<number, string> = {}
  if (!isRecord(raw)) return comments
  for (const [key, value] of Object.entries(raw)) {
    const step = Number(key)
    if (!Number.isInteger(step) || step < 0) continue
    if (maxStep !== undefined && step > maxStep) continue
    if (typeof value !== 'string') continue
    const text = truncateGrapheme(value.trim(), MAX_COMMENT_LENGTH)
    if (text) comments[step] = text
  }
  return comments
}

export const normalizeArchiveEvents = (
  raw: unknown,
  maxStep: number,
  maxEvents = MAX_REPLAY_EVENTS,
): ReplayEvent[] => {
  if (!Array.isArray(raw)) return []
  const limit = Math.max(0, Math.floor(maxEvents))
  const events: ReplayEvent[] = []
  for (let index = 0; index < raw.length && events.length < limit; index += 1) {
    const item = raw[index]
    if (!isRecord(item) || typeof item.text !== 'string') continue
    const text = truncateGrapheme(item.text.trim(), MAX_EVENT_TEXT_LENGTH)
    if (!text) continue
    const step = Math.max(
      0,
      Math.min(
        maxStep,
        typeof item.step === 'number' && Number.isFinite(item.step)
          ? Math.round(item.step)
          : 0,
      ),
    )
    const id =
      typeof item.id === 'number' && Number.isFinite(item.id) && item.id > 0
        ? Math.round(item.id)
        : index + 1
    const kind = isReplayEventKind(item.kind) ? item.kind : inferReplayEventKind(text)
    const event: ReplayEvent = { id, step, text, kind }
    if (item.seat === null) event.seat = null
    else if (isSeat(item.seat)) event.seat = item.seat
    events.push(event)
  }
  return events
}

const normalizeTimeline = (raw: unknown): GameState[] | null => {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const timeline: GameState[] = []
  for (const snapshot of raw) {
    // 白名单重建（data#3）：深嵌套未知字段在校验后即被剥离，后续 cloneGame / 序列化不再爆栈
    const clean = sanitizeGameState(snapshot)
    if (!clean) return null
    timeline.push(clean)
  }
  return timeline
}

// 归档玩家名按座位下标对齐：固定 4 位、逐座位截断，空位保留 ''，非数组回退 4 个空占位。
// 旧版压缩格式（非 4 长度，已过滤空位）按时间线推断出的参赛座位顺序依次填入。
export const normalizeSeatPlayerNames = (
  raw: unknown,
  timeline?: readonly GameState[],
): string[] => {
  if (!Array.isArray(raw)) return ['', '', '', '']
  const sanitize = (value: unknown): string =>
    typeof value === 'string' ? truncateGrapheme(value.trim(), MAX_PLAYER_NAME_LENGTH) : ''
  const isLegacyCompact =
    raw.length !== 4 &&
    raw.every((value) => typeof value === 'string' && value.trim() !== '')
  if (!isLegacyCompact) {
    return [0, 1, 2, 3].map((seat) => sanitize(raw[seat]))
  }
  const names = raw.slice(0, 4).map(sanitize).filter((name) => name !== '')
  const first = timeline && timeline.length > 0 ? timeline[0] : undefined
  const inferred = participantsFromFirstFrame(first)
  const order = inferred && inferred.length > 0 ? inferred : [...SEATS]
  const result = ['', '', '', '']
  let index = 0
  for (const seat of order) {
    if (index >= names.length) break
    result[seat] = names[index] as string
    index += 1
  }
  for (const seat of SEATS) {
    if (index >= names.length) break
    if (result[seat] === '') {
      result[seat] = names[index] as string
      index += 1
    }
  }
  return result
}

const normalizeEntry = (raw: unknown): ArchivedReplay | null => {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null
  const rawTimeline = normalizeTimeline(raw.timeline)
  if (!rawTimeline) return null
  const timeline = fillMissingParticipants(rawTimeline)
  const createdAt = normalizeTimestamp(raw.createdAt) ?? 0
  const mode =
    typeof raw.mode === 'string' && (MODES as readonly string[]).includes(raw.mode)
      ? (raw.mode as ReplayArchiveMode)
      : 'hotseat'
  const playerNames = normalizeSeatPlayerNames(raw.playerNames, timeline)
  const events = normalizeArchiveEvents(raw.events, timeline.length - 1)
  const maxStep = timeline.length - 1
  const entry: ArchivedReplay = {
    id: raw.id.trim(),
    name:
      typeof raw.name === 'string'
        ? normalizeReplayName(raw.name, defaultReplayName(createdAt, mode))
        : defaultReplayName(createdAt, mode),
    createdAt,
    mode,
    playerNames,
    moveCount:
      typeof raw.moveCount === 'number' && Number.isFinite(raw.moveCount)
        ? Math.max(0, Math.round(raw.moveCount))
        : (timeline[timeline.length - 1]?.moveCount ?? 0),
    winner: normalizeArchiveWinner(raw.winner),
    favorite: raw.favorite === true,
    rulesVersion:
      typeof raw.rulesVersion === 'number' && Number.isFinite(raw.rulesVersion)
        ? raw.rulesVersion
        : 0,
    timeline,
    events,
    comments: normalizeReplayComments(raw.comments, maxStep),
    perspective: isSeat(raw.perspective) ? raw.perspective : 0,
  }
  if (typeof raw.instanceId === 'string' && raw.instanceId.trim()) {
    entry.instanceId = raw.instanceId.trim()
  }
  return entry
}

/**
 * 淘汰策略：总上限内只移除最早的非收藏对局；收藏对局不参与自动淘汰。
 */
export const applyReplayArchiveLimit = (
  replays: readonly ArchivedReplay[],
  limit = REPLAY_ARCHIVE_LIMIT,
): ArchivedReplay[] => {
  const kept = [...replays]
  while (kept.length > limit) {
    let oldestIndex = -1
    for (let index = 0; index < kept.length; index += 1) {
      if (kept[index].favorite) continue
      if (
        oldestIndex === -1 ||
        kept[index].createdAt < kept[oldestIndex].createdAt ||
        (kept[index].createdAt === kept[oldestIndex].createdAt && index > oldestIndex)
      ) {
        oldestIndex = index
      }
    }
    if (oldestIndex === -1) break
    kept.splice(oldestIndex, 1)
  }
  return kept
}

export const normalizeArchivedReplays = (
  raw: unknown,
  limit = REPLAY_ARCHIVE_LIMIT,
): ArchivedReplay[] => {
  const source = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.replays)
      ? raw.replays
      : []
  const seenIds = new Set<string>()
  const seenInstances = new Set<string>()
  const normalized: ArchivedReplay[] = []
  for (const item of source) {
    const entry = normalizeEntry(item)
    if (!entry) continue
    if (seenIds.has(entry.id)) continue
    if (entry.instanceId) {
      if (seenInstances.has(entry.instanceId)) continue
      seenInstances.add(entry.instanceId)
    }
    seenIds.add(entry.id)
    normalized.push(entry)
  }
  normalized.sort((a, b) => b.createdAt - a.createdAt)
  return applyReplayArchiveLimit(normalized, limit)
}

export const createArchivedReplay = (
  input: ArchivedReplayInput,
  existing: readonly ArchivedReplay[] = [],
): ArchivedReplay => {
  const createdAt =
    typeof input.createdAt === 'number' && Number.isFinite(input.createdAt)
      ? input.createdAt
      : Date.now()
  const entry: ArchivedReplay = {
    id: nextReplayId(existing, createdAt),
    name: normalizeReplayName(
      input.name ?? '',
      defaultReplayName(createdAt, input.mode),
    ),
    createdAt,
    mode: input.mode,
    playerNames: normalizeSeatPlayerNames(input.playerNames, input.timeline),
    moveCount: Math.max(0, Math.round(input.moveCount)),
    winner: normalizeArchiveWinner(input.winner),
    favorite: input.favorite === true,
    rulesVersion: input.rulesVersion,
    timeline: input.timeline.map((snapshot) => snapshot),
    events: input.events.slice(0, MAX_REPLAY_EVENTS).map((event) => ({ ...event })),
    comments: normalizeReplayComments(input.comments),
    perspective: input.perspective,
  }
  if (input.instanceId) entry.instanceId = input.instanceId
  return entry
}

export const addArchivedReplay = (
  replays: readonly ArchivedReplay[],
  entry: ArchivedReplay,
  limit = REPLAY_ARCHIVE_LIMIT,
): ArchivedReplay[] => {
  if (entry.instanceId && replays.some((item) => item.instanceId === entry.instanceId)) {
    return [...replays]
  }
  if (replays.some((item) => item.id === entry.id)) return [...replays]
  const next = [entry, ...replays]
  next.sort((a, b) => b.createdAt - a.createdAt)
  return applyReplayArchiveLimit(next, limit)
}

export const renameArchivedReplay = (
  replays: readonly ArchivedReplay[],
  id: string,
  name: string,
): ArchivedReplay[] => {
  const trimmed = truncateGrapheme(name.trim(), MAX_REPLAY_NAME_LENGTH)
  if (!trimmed) return [...replays]
  return replays.map((item) => (item.id === id ? { ...item, name: trimmed } : item))
}

export const toggleArchivedReplayFavorite = (
  replays: readonly ArchivedReplay[],
  id: string,
): ArchivedReplay[] =>
  replays.map((item) => (item.id === id ? { ...item, favorite: !item.favorite } : item))

export const deleteArchivedReplay = (
  replays: readonly ArchivedReplay[],
  id: string,
): ArchivedReplay[] => replays.filter((item) => item.id !== id)

const SEATS: readonly Seat[] = [0, 1, 2, 3]

const teamsFromTimeline = (
  timeline: readonly GameState[] | undefined,
): Record<Seat, Team> | undefined => {
  if (!Array.isArray(timeline)) return undefined
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const teams = timeline[index]?.teams
    if (teams) return teams
  }
  return undefined
}

const participantsFromFirstFrame = (first: GameState | undefined): Seat[] | null => {
  if (!first || !first.board) return null
  if (first.participants) {
    const explicit = SEATS.filter((seat) => first.participants?.[seat])
    return explicit.length > 0 ? explicit : null
  }
  const withPieces = new Set<Seat>()
  for (const piece of Object.values(first.board)) {
    if (piece) withPieces.add(piece.owner)
  }
  const participants = SEATS.filter(
    (seat) => withPieces.has(seat) || first.eliminated?.[seat] !== true,
  )
  return participants.length > 0 ? participants : null
}

const fillMissingParticipants = (timeline: GameState[]): GameState[] => {
  const participants = participantsFromFirstFrame(timeline[0])
  if (!participants) return timeline
  const record = { 0: false, 1: false, 2: false, 3: false } as Record<Seat, boolean>
  for (const seat of participants) record[seat] = true
  return timeline.map((frame) =>
    frame.participants ? frame : { ...frame, participants: { ...record } },
  )
}

// 兼容缺少时间线的旧归档 / 双人局记录：恰为对位两座有名字、另两座为空字符串时按座位顺序分属两队
const duelSeatsFromNames = (playerNames: readonly string[]): [Seat, Seat] | null => {
  if (!Array.isArray(playerNames) || playerNames.length !== 4) return null
  const named = SEATS.filter((seat) => (playerNames[seat] ?? '').trim() !== '')
  if (named.length !== 2 || named[1] - named[0] !== 2) return null
  if (SEATS.some((seat) => !named.includes(seat) && playerNames[seat] !== '')) return null
  return [named[0], named[1]]
}

export const replayWinnerText = (replay: ArchivedReplay): string => {
  if (replay.winner === 'draw') return '和棋'
  if (replay.winner === null) return '未分胜负'
  const winner = replay.winner
  const timeline = Array.isArray(replay.timeline) ? replay.timeline : []
  let seats: Seat[] | null = null
  if (timeline.length > 0) {
    const teams = teamsFromTimeline(timeline)
    const participants = participantsFromFirstFrame(timeline[0])
    if (teams || participants) {
      const eligible = participants ?? [...SEATS]
      const resolved = eligible.filter((seat) =>
        teams ? teams[seat] === winner : seat % 2 === winner,
      )
      if (resolved.length > 0) seats = resolved
    }
  }
  if (!seats) {
    const duel = duelSeatsFromNames(replay.playerNames)
    if (duel) seats = [winner === 0 ? duel[0] : duel[1]]
  }
  if (!seats || seats.length === 0) {
    seats = winner === 0 ? [0, 2] : [1, 3]
  }
  const names = seats.map((seat) => replay.playerNames[seat] || `玩家${seat + 1}`)
  return `${names.join('、')} 获胜`
}

const archiveStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export const loadReplayArchive = (): ArchivedReplay[] => {
  const storage = archiveStorage()
  if (!storage) return []
  try {
    const raw = storage.getItem(REPLAY_ARCHIVE_KEY)
    if (!raw) return []
    return normalizeArchivedReplays(JSON.parse(raw) as unknown)
  } catch {
    return []
  }
}

export const saveReplayArchive = (replays: readonly ArchivedReplay[]): boolean => {
  const storage = archiveStorage()
  if (!storage) return false
  try {
    storage.setItem(REPLAY_ARCHIVE_KEY, JSON.stringify(replays))
    return true
  } catch {
    return false
  }
}

// 归档总体积预算：超出时优先淘汰最旧的非收藏条目，缓解持续收录复盘撑爆 localStorage。
// Chromium 实测单 origin localStorage 配额约 5.18M chars（perf 探针），旧预算 4.5MiB 单独
// 即可占满配额，与长局自动存档（0.7M~2.7M chars）冲突导致写入失败（perf#2）。
// 这里为自动存档预留 1.25MiB（约 230 步对局），归档预算相应下调；
// 终局路径同时先清理同局自动存档再写归档（见 gameStore 订阅器），双重保证可靠落盘。
export const AUTOSAVE_BYTE_RESERVE = 1.25 * 1024 * 1024
export const ARCHIVE_BYTE_BUDGET = 4.5 * 1024 * 1024 - AUTOSAVE_BYTE_RESERVE

const utf8ByteLength = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length

// 序列化失败的条目（如外部构造的环形引用）按无穷大体积处理：优先淘汰；
// 淘汰不掉（收藏）时按超出预算处理其余条目，而不是让 RangeError 逃逸出裁剪流程
const safeUtf8ByteLength = (value: unknown): number => {
  try {
    return utf8ByteLength(value)
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

/** 单条归档条目的 UTF-8 字节体积估算；序列化失败返回 Infinity。 */
export const estimateEntryBytes = (entry: ArchivedReplay): number => safeUtf8ByteLength(entry)

export const pruneArchiveByBudget = (
  replays: readonly ArchivedReplay[],
  budget: number = ARCHIVE_BYTE_BUDGET,
): ArchivedReplay[] => {
  const kept = [...replays].sort((a, b) => b.createdAt - a.createdAt)
  const removable = kept.filter((item) => !item.favorite)
  // perf#6：每条目只序列化一次，淘汰时按字节增量扣减。
  // JSON 数组序列化体积 = Σ条目体积 + 括号 + 逗号，与整包 stringify 估算完全一致，预算语义不变。
  const sizes = kept.map((entry) => safeUtf8ByteLength(entry))
  const estimateOf = (count: number, sum: number): number =>
    count === 0 ? 2 : sum + 2 + (count - 1)
  let sum = sizes.reduce((acc, size) => acc + size, 0)
  let estimate = estimateOf(kept.length, sum)
  while (estimate > budget && removable.length > 0) {
    const oldest = removable.pop()
    if (!oldest) break
    const index = kept.indexOf(oldest)
    if (index >= 0) {
      sum -= sizes[index] as number
      kept.splice(index, 1)
      sizes.splice(index, 1)
      estimate = estimateOf(kept.length, sum)
    }
  }
  return kept
}