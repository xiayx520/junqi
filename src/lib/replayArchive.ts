import type { GameState, Seat, Team } from '../game/types'
import {
  inferReplayEventKind,
  isReplayEventKind,
  type ReplayEvent,
} from '../game/replayAnalysis'

export const REPLAY_ARCHIVE_KEY = 'junqi.replays.v1'
export const REPLAY_ARCHIVE_LIMIT = 12
export const REPLAY_NAME_MAX_LENGTH = 24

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

export const normalizeReplayName = (name: string, fallback = '未命名对局'): string => {
  const trimmed = name.trim().slice(0, REPLAY_NAME_MAX_LENGTH)
  return trimmed || fallback
}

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
    const text = value.trim()
    if (text) comments[step] = text
  }
  return comments
}

export const normalizeArchiveEvents = (
  raw: unknown,
  maxStep: number,
): ReplayEvent[] => {
  if (!Array.isArray(raw)) return []
  const events: ReplayEvent[] = []
  raw.forEach((item, index) => {
    if (!isRecord(item) || typeof item.text !== 'string') return
    const text = item.text.trim()
    if (!text) return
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
    if (isSeat(item.seat)) event.seat = item.seat
    events.push(event)
  })
  return events
}

const normalizeTimeline = (raw: unknown): GameState[] | null => {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const timeline: GameState[] = []
  for (const snapshot of raw) {
    if (!isRecord(snapshot) || !isRecord(snapshot.board)) return null
    timeline.push(snapshot as unknown as GameState)
  }
  return timeline
}

const normalizeEntry = (raw: unknown): ArchivedReplay | null => {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null
  const timeline = normalizeTimeline(raw.timeline)
  if (!timeline) return null
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : 0
  const mode =
    typeof raw.mode === 'string' && (MODES as readonly string[]).includes(raw.mode)
      ? (raw.mode as ReplayArchiveMode)
      : 'hotseat'
  const playerNames = Array.isArray(raw.playerNames)
    ? raw.playerNames
        .filter((name): name is string => typeof name === 'string')
        .map((name) => name.trim())
        .filter(Boolean)
        .slice(0, 4)
    : []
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
    playerNames: input.playerNames.map((name) => name.trim()).filter(Boolean).slice(0, 4),
    moveCount: Math.max(0, Math.round(input.moveCount)),
    winner: normalizeArchiveWinner(input.winner),
    favorite: input.favorite === true,
    rulesVersion: input.rulesVersion,
    timeline: input.timeline.map((snapshot) => snapshot),
    events: input.events.map((event) => ({ ...event })),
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
  const trimmed = name.trim().slice(0, REPLAY_NAME_MAX_LENGTH)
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

export const replayWinnerText = (replay: ArchivedReplay): string => {
  if (replay.winner === 'draw') return '和棋'
  if (replay.winner === null) return '未分胜负'
  const seats: Seat[] = replay.winner === 0 ? [0, 2] : [1, 3]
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

export const saveReplayArchive = (replays: readonly ArchivedReplay[]): void => {
  const storage = archiveStorage()
  if (!storage) return
  try {
    storage.setItem(REPLAY_ARCHIVE_KEY, JSON.stringify(replays))
  } catch {
    // 忽略隐私模式或容量不足导致的保存失败
  }
}