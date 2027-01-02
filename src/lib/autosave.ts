import { nodesById } from '../game/board.ts'
import { REAL_PIECE_TYPE_SET } from '../game/pieces.ts'
import { validateLayout } from '../game/setup.ts'
import type {
  AiDifficulty,
  GameState,
  Layout,
  Move,
  MoveRecord,
  Piece,
  PieceMark,
  PieceType,
  Seat,
  VisibilityMode,
} from '../game/types.ts'
import { RULES_VERSION } from '../net/protocol.ts'
import { isReplayEventKind, MAX_REPLAY_EVENTS, type ReplayEvent } from '../game/replayAnalysis.ts'
import { MAX_EVENT_TEXT_LENGTH, normalizeTimestamp, truncateGrapheme } from './text.ts'

export const AUTOSAVE_KEY = 'junqi.autosave.v1'
export const AUTOSAVE_SCHEMA_VERSION = 1
export const LOCAL_TURN_MS = 30_000

export type LocalBattleMode = 'ai' | 'hotseat'

export interface LocalBattleSettings {
  mode: LocalBattleMode
  visibility: VisibilityMode
  wordMode: 'two' | 'one'
  autoRotate: boolean
  aiDifficulty: AiDifficulty
  aiTimeBudgetMs: number
}

export interface HandoffState {
  seat: Seat
  kind: 'setup' | 'play'
  // 设置中切换明暗度生成的同回合交接：关闭幕布后按已消耗时间继续原回合剩余时间
  resumeElapsedMs?: number
}

export interface LocalAutosave {
  schemaVersion: number
  rulesVersion: number
  savedAt: number
  mode: LocalBattleMode
  battleSettings: LocalBattleSettings
  game: GameState
  timeline: GameState[]
  layouts: Record<Seat, Layout>
  marks: Record<string, PieceMark>
  replayEvents: ReplayEvent[]
  systemLogs: string[]
  strikes: Record<Seat, number>
  perspective: Seat
  handoff: HandoffState | null
  paused: boolean
  turnRemainingMs: number
  // 写入时回合时钟是否因本地弹窗冻结；旧存档无此字段按时钟仍在走处理
  clockFrozen?: boolean
  // 本局实例标识：跨标签页识别自动存档是否属于当前对局，避免静默覆盖其他标签页的进度
  instanceId?: string
  // 写入该存档的浏览器标签页标识（sessionStorage 级），用于检测跨标签页存档冲突
  ownerTabId?: string
}

export type LocalAutosaveDraft = Omit<
  LocalAutosave,
  'schemaVersion' | 'rulesVersion' | 'savedAt'
>

const PIECE_TYPES = REAL_PIECE_TYPE_SET
const PIECE_MARKS = new Set<string>([
  ...PIECE_TYPES,
  'alert',
  'question',
  'big',
  'small',
  'bar1',
  'bar2',
  'bar3',
])
const OUTCOMES = new Set(['move', 'attackerWins', 'defenderWins', 'bothDie', 'flagCaptured'])
const SEATS = [0, 1, 2, 3] as const

// 单步路径最多经过全部棋盘节点；超出棋盘节点数或含未知节点的 path 只可能来自外部畸形数据
export const MAX_MOVE_PATH_LENGTH = Object.keys(nodesById).length

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isSeat = (value: unknown): value is Seat =>
  typeof value === 'number' && (SEATS as readonly number[]).includes(value)

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const isPiece = (value: unknown): value is Piece =>
  isRecord(value) &&
  typeof value.id === 'string' &&
  value.id.length > 0 &&
  typeof value.type === 'string' &&
  PIECE_TYPES.has(value.type) &&
  isSeat(value.owner)

const isMove = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.from === 'string' &&
  typeof value.to === 'string' &&
  (value.path === undefined ||
    (Array.isArray(value.path) &&
      value.path.length <= MAX_MOVE_PATH_LENGTH &&
      value.path.every((item) => typeof item === 'string' && Boolean(nodesById[item]))))

const isMoveRecord = (value: unknown): boolean => {
  if (!isRecord(value)) return false
  if (!isNonNegativeInt(value.index) || !isSeat(value.seat)) return false
  if (typeof value.from !== 'string' || typeof value.to !== 'string') return false
  if (typeof value.pieceType !== 'string' || !PIECE_TYPES.has(value.pieceType)) return false
  if (typeof value.pieceId !== 'string') return false
  if (value.capturedType !== null && !(typeof value.capturedType === 'string' && PIECE_TYPES.has(value.capturedType))) {
    return false
  }
  if (value.capturedOwner !== null && !isSeat(value.capturedOwner)) return false
  if (typeof value.outcome !== 'string' || !OUTCOMES.has(value.outcome)) return false
  if (typeof value.commanderDown !== 'boolean') return false
  if (value.flagDown !== undefined && typeof value.flagDown !== 'boolean') return false
  return true
}

const isSeatBooleanRecord = (value: unknown): value is Record<Seat, boolean> =>
  isRecord(value) && SEATS.every((seat) => typeof value[seat] === 'boolean')

export const isGameState = (value: unknown): value is GameState => {
  if (!isRecord(value) || !isRecord(value.board)) return false
  const nodeIds = Object.keys(nodesById)
  if (Object.keys(value.board).length !== nodeIds.length) return false
  const seenPieceIds = new Set<string>()
  for (const nodeId of nodeIds) {
    if (!(nodeId in value.board)) return false
    const piece = value.board[nodeId]
    if (piece === null) continue
    if (!isPiece(piece) || !nodesById[nodeId]) return false
    if (seenPieceIds.has(piece.id)) return false
    seenPieceIds.add(piece.id)
  }
  for (const key of Object.keys(value.board)) {
    if (!nodesById[key]) return false
  }
  if (!isSeat(value.turn)) return false
  if (!isNonNegativeInt(value.moveCount) || !isNonNegativeInt(value.noCaptureMoves)) return false
  if (!isSeatBooleanRecord(value.eliminated) || !isSeatBooleanRecord(value.revealedFlags)) return false
  if (value.winner !== null && value.winner !== 0 && value.winner !== 1 && value.winner !== 'draw') {
    return false
  }
  if (value.lastMove !== null && !isMove(value.lastMove)) return false
  if (value.record !== null && !isMoveRecord(value.record)) return false
  if (value.teams !== undefined) {
    const teams = value.teams
    if (!isRecord(teams) || !SEATS.every((seat) => teams[seat] === 0 || teams[seat] === 1)) {
      return false
    }
  }
  if (value.participants !== undefined && !isSeatBooleanRecord(value.participants)) {
    return false
  }
  return true
}

const sanitizeMove = (value: Move | null): Move | null => {
  if (!value) return null
  const move: Move = { from: value.from, to: value.to }
  if (value.path !== undefined) move.path = [...value.path]
  return move
}

const sanitizeMoveRecord = (value: MoveRecord | null): MoveRecord | null => {
  if (!value) return null
  const record: MoveRecord = {
    index: value.index,
    seat: value.seat,
    from: value.from,
    to: value.to,
    pieceType: value.pieceType,
    pieceId: value.pieceId,
    capturedType: value.capturedType,
    capturedOwner: value.capturedOwner,
    outcome: value.outcome,
    commanderDown: value.commanderDown,
  }
  if (value.flagDown !== undefined) record.flagDown = value.flagDown
  return record
}

// 根因族 1：外部快照（自动存档 / 复盘导入 / 归档）校验通过后只按白名单字段重建，
// 丢弃未知字段（深嵌套未知字段会让 JSON.stringify / structuredClone 抛 RangeError）。
// 合法旧数据的全部已知字段原样保留，行为兼容。
export const sanitizeGameState = (value: unknown): GameState | null => {
  if (!isGameState(value)) return null
  const board: GameState['board'] = {}
  for (const [nodeId, piece] of Object.entries(value.board)) {
    board[nodeId] = piece === null ? null : { id: piece.id, type: piece.type, owner: piece.owner }
  }
  const teams = value.teams
  const participants = value.participants
  const game: GameState = {
    board,
    turn: value.turn,
    moveCount: value.moveCount,
    noCaptureMoves: value.noCaptureMoves,
    eliminated: {
      0: value.eliminated[0],
      1: value.eliminated[1],
      2: value.eliminated[2],
      3: value.eliminated[3],
    },
    revealedFlags: {
      0: value.revealedFlags[0],
      1: value.revealedFlags[1],
      2: value.revealedFlags[2],
      3: value.revealedFlags[3],
    },
    winner: value.winner,
    lastMove: sanitizeMove(value.lastMove),
    record: sanitizeMoveRecord(value.record),
  }
  if (teams !== undefined) {
    game.teams = { 0: teams[0], 1: teams[1], 2: teams[2], 3: teams[3] }
  }
  if (participants !== undefined) {
    game.participants = {
      0: participants[0],
      1: participants[1],
      2: participants[2],
      3: participants[3],
    }
  }
  return game
}

const normalizeLayouts = (raw: unknown): Record<Seat, Layout> | null => {
  if (!isRecord(raw)) return null
  const layouts = {} as Record<Seat, Layout>
  for (const seat of SEATS) {
    const source = raw[seat]
    if (!isRecord(source)) return null
    const layout: Layout = {}
    for (const [nodeId, type] of Object.entries(source)) {
      if (!nodesById[nodeId] || typeof type !== 'string' || !PIECE_TYPES.has(type)) return null
      layout[nodeId] = type as PieceType
    }
    if (validateLayout(seat, layout).length > 0) return null
    layouts[seat] = layout
  }
  return layouts
}

const normalizeBattleSettings = (raw: unknown, mode: LocalBattleMode): LocalBattleSettings | null => {
  if (!isRecord(raw) || raw.mode !== mode) return null
  if (raw.visibility !== 'open' && raw.visibility !== 'partner' && raw.visibility !== 'dark') {
    return null
  }
  if (raw.wordMode !== 'two' && raw.wordMode !== 'one') return null
  if (typeof raw.autoRotate !== 'boolean') return null
  if (
    raw.aiDifficulty !== 'random' &&
    raw.aiDifficulty !== 'heuristic' &&
    raw.aiDifficulty !== 'search' &&
    raw.aiDifficulty !== 'mcts'
  ) {
    return null
  }
  if (
    typeof raw.aiTimeBudgetMs !== 'number' ||
    !Number.isFinite(raw.aiTimeBudgetMs) ||
    raw.aiTimeBudgetMs <= 0
  ) {
    return null
  }
  return {
    mode,
    visibility: raw.visibility,
    wordMode: raw.wordMode,
    autoRotate: raw.autoRotate,
    aiDifficulty: raw.aiDifficulty,
    aiTimeBudgetMs: Math.min(60_000, Math.max(50, Math.round(raw.aiTimeBudgetMs))),
  }
}

const normalizeMarks = (raw: unknown): Record<string, PieceMark> => {
  if (!isRecord(raw)) return {}
  const marks: Record<string, PieceMark> = {}
  for (const [pieceId, mark] of Object.entries(raw)) {
    if (typeof mark === 'string' && PIECE_MARKS.has(mark)) {
      marks[pieceId] = mark as PieceMark
    }
  }
  return marks
}

// 与归档 normalizeArchiveEvents 统一口径：文本截断到 MAX_EVENT_TEXT_LENGTH；
// 超出 MAX_REPLAY_EVENTS 时保留最新的有效事件，避免刷新后静默丢失最新一条（data#6）。
const normalizeReplayEvents = (raw: unknown, maxStep: number): ReplayEvent[] => {
  if (!Array.isArray(raw)) return []
  const events: ReplayEvent[] = []
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (!isRecord(item) || typeof item.text !== 'string') continue
    const text = truncateGrapheme(item.text.trim(), MAX_EVENT_TEXT_LENGTH)
    if (!text) continue
    const step =
      typeof item.step === 'number' && Number.isFinite(item.step)
        ? Math.max(0, Math.min(maxStep, Math.round(item.step)))
        : 0
    const id =
      typeof item.id === 'number' && Number.isFinite(item.id) && item.id > 0
        ? Math.round(item.id)
        : index + 1
    const event: ReplayEvent = { id, step, text }
    if (isReplayEventKind(item.kind)) event.kind = item.kind
    if (item.seat === null) event.seat = null
    else if (typeof item.seat === 'number' && [0, 1, 2, 3].includes(item.seat)) {
      event.seat = item.seat as Seat
    }
    events.push(event)
  }
  return events.length > MAX_REPLAY_EVENTS
    ? events.slice(events.length - MAX_REPLAY_EVENTS)
    : events
}

const normalizeStrikes = (raw: unknown): Record<Seat, number> => {
  const strikes = { 0: 0, 1: 0, 2: 0, 3: 0 } as Record<Seat, number>
  if (!isRecord(raw)) return strikes
  for (const seat of SEATS) {
    const value = raw[seat]
    if (isNonNegativeInt(value)) strikes[seat] = value
  }
  return strikes
}

const validateAutosave = (raw: unknown): LocalAutosave | null => {
  if (!isRecord(raw)) return null
  if (raw.schemaVersion !== AUTOSAVE_SCHEMA_VERSION || raw.rulesVersion !== RULES_VERSION) {
    return null
  }
  if (normalizeTimestamp(raw.savedAt) === null) return null
  if (raw.mode !== 'ai' && raw.mode !== 'hotseat') return null
  const mode = raw.mode
  const battleSettings = normalizeBattleSettings(raw.battleSettings, mode)
  if (!battleSettings) return null
  const game = sanitizeGameState(raw.game)
  if (!game || game.winner !== null) return null
  if (!Array.isArray(raw.timeline) || raw.timeline.length === 0) return null
  const timeline: GameState[] = []
  for (const snapshot of raw.timeline) {
    const clean = sanitizeGameState(snapshot)
    if (!clean || clean.winner !== null) return null
    timeline.push(clean)
  }
  if (JSON.stringify(timeline[timeline.length - 1]) !== JSON.stringify(game)) return null
  const layouts = normalizeLayouts(raw.layouts)
  if (!layouts) return null
  if (!isSeat(raw.perspective)) return null
  let handoff: HandoffState | null = null
  if (raw.handoff !== null && raw.handoff !== undefined) {
    if (
      !isRecord(raw.handoff) ||
      raw.handoff.kind !== 'play' ||
      !isSeat(raw.handoff.seat) ||
      raw.handoff.seat !== game.turn
    ) {
      return null
    }
    handoff = { seat: raw.handoff.seat, kind: 'play' }
    if (
      typeof raw.handoff.resumeElapsedMs === 'number' &&
      Number.isFinite(raw.handoff.resumeElapsedMs)
    ) {
      handoff.resumeElapsedMs = Math.max(
        0,
        Math.min(LOCAL_TURN_MS, raw.handoff.resumeElapsedMs),
      )
    }
  }
  const paused = !handoff && raw.paused === true
  const clockFrozen = raw.clockFrozen === true
  const savedAt = normalizeTimestamp(raw.savedAt) ?? 0
  const storedRemaining =
    typeof raw.turnRemainingMs === 'number' && Number.isFinite(raw.turnRemainingMs)
      ? Math.max(0, Math.min(LOCAL_TURN_MS, raw.turnRemainingMs))
      : LOCAL_TURN_MS
  // 交接中按已消耗时间还原剩余；暂停 / 弹窗冻结 / 交接存档保持冻结语义；
  // 其余（含旧存档缺少 clockFrozen）按时钟一直在走，按距 savedAt 的流逝时间扣减
  let turnRemainingMs: number
  if (handoff) {
    turnRemainingMs = Math.max(0, LOCAL_TURN_MS - (handoff.resumeElapsedMs ?? 0))
  } else if (paused || clockFrozen) {
    turnRemainingMs = storedRemaining
  } else {
    const elapsedSinceSave = Math.max(0, Date.now() - savedAt)
    turnRemainingMs = Math.max(
      0,
      Math.min(LOCAL_TURN_MS, storedRemaining - elapsedSinceSave),
    )
  }
  const record: LocalAutosave = {
    schemaVersion: AUTOSAVE_SCHEMA_VERSION,
    rulesVersion: RULES_VERSION,
    savedAt,
    mode,
    battleSettings,
    game,
    timeline,
    layouts,
    marks: normalizeMarks(raw.marks),
    replayEvents: normalizeReplayEvents(raw.replayEvents, timeline.length - 1),
    systemLogs: Array.isArray(raw.systemLogs)
      ? raw.systemLogs.filter((line): line is string => typeof line === 'string')
      : [],
    strikes: normalizeStrikes(raw.strikes),
    perspective: raw.perspective,
    handoff,
    paused,
    turnRemainingMs,
  }
  if (clockFrozen) record.clockFrozen = true
  if (typeof raw.instanceId === 'string' && raw.instanceId.trim()) {
    record.instanceId = raw.instanceId.trim()
  }
  if (typeof raw.ownerTabId === 'string' && raw.ownerTabId.trim()) {
    record.ownerTabId = raw.ownerTabId.trim().slice(0, 64)
  }
  return record
}

const storage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

const tabStorage = (): Storage | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

// 写入前统一事件口径（文本截断、按 MAX_REPLAY_EVENTS 保留最新、无效条目丢弃），
// 保证落盘数据不超限，读取侧不再需要静默丢数据
export const buildAutosaveRecord = (draft: LocalAutosaveDraft): LocalAutosave => ({
  ...draft,
  replayEvents: normalizeReplayEvents(
    draft.replayEvents,
    Math.max(0, draft.timeline.length - 1),
  ),
  schemaVersion: AUTOSAVE_SCHEMA_VERSION,
  rulesVersion: RULES_VERSION,
  savedAt: Date.now(),
})

export const saveAutosave = (draft: LocalAutosaveDraft): boolean => {
  const target = storage()
  if (!target) return false
  try {
    target.setItem(AUTOSAVE_KEY, JSON.stringify(buildAutosaveRecord(draft)))
    return true
  } catch {
    return false
  }
}

// 每个标签页在 sessionStorage 保留自己的最近自动存档备份：刷新时若公共存档已被其他标签页覆盖，
// 仍可识别冲突并让用户选择恢复本标签页上局或其他标签页最近存档。
const TAB_AUTOSAVE_KEY = 'junqi.autosave.tab'

export const saveTabAutosaveBackup = (draft: LocalAutosaveDraft): boolean => {
  const target = tabStorage()
  if (!target) return false
  try {
    target.setItem(TAB_AUTOSAVE_KEY, JSON.stringify(buildAutosaveRecord(draft)))
    return true
  } catch {
    return false
  }
}

export const clearTabAutosaveBackup = (): void => {
  const target = tabStorage()
  if (!target) return
  try {
    target.removeItem(TAB_AUTOSAVE_KEY)
  } catch {
    // 忽略存储失败
  }
}

export const loadTabAutosaveBackup = (): LocalAutosave | null => {
  const target = tabStorage()
  if (!target) return null
  try {
    const rawText = target.getItem(TAB_AUTOSAVE_KEY)
    if (!rawText) return null
    const normalized = validateAutosave(JSON.parse(rawText) as unknown)
    if (!normalized) clearTabAutosaveBackup()
    return normalized
  } catch {
    clearTabAutosaveBackup()
    return null
  }
}

export const clearAutosave = (): void => {
  const target = storage()
  if (!target) return
  try {
    target.removeItem(AUTOSAVE_KEY)
  } catch {
    // 忽略存储失败
  }
}

export const loadAutosave = (): LocalAutosave | null => {
  const target = storage()
  if (!target) return null
  let rawText: string | null
  try {
    rawText = target.getItem(AUTOSAVE_KEY)
  } catch {
    return null
  }
  if (!rawText) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    clearAutosave()
    return null
  }
  // 校验 / 归一化全程异常保护（data#1）：畸形存档安全清理并回退 null，
  // 与 loadTabAutosaveBackup 一致，避免 gameStore 顶层初始化崩溃白屏
  try {
    const normalized = validateAutosave(parsed)
    if (!normalized) clearAutosave()
    return normalized
  } catch {
    clearAutosave()
    return null
  }
}