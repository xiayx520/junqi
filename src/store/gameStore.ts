import { create } from 'zustand'
import { HUMAN_SEAT } from '../game/ai'

// AI 回合抛错后的最大自动重试次数（达到后停止重试并提示玩家）
export const AI_MAX_RETRIES = 3
import { chooseAiMoveAsync } from '../game/aiClient'
import { AI_LAYOUT_SEATS, createAiGameLayouts, createAiLayout, replaceAiSeats } from '../game/aiLayout'
import {
  advanceTurnFrom,
  applyMove,
  cloneGame,
  createGame,
  eliminateSeat,
} from '../game/engine'
import { computeScores } from '../game/levels'
import { findMovePath, getLegalMoves } from '../game/moves'
import {
  DEFAULT_REPLAY_SPEED,
  MAX_REPLAY_EVENTS,
  normalizeReplaySpeed,
  resolveReplayEventKind,
  resolveReplayEventSeat,
  type ReplayEvent,
  type ReplayEventKind,
  type ReplaySpeed,
} from '../game/replayAnalysis'
import {
  addArchivedReplay,
  createArchivedReplay,
  deleteArchivedReplay as removeArchivedReplay,
  estimateEntryBytes,
  ARCHIVE_BYTE_BUDGET,
  loadReplayArchive,
  REPLAY_ARCHIVE_KEY,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_TIMELINE_FRAMES,
  normalizeArchiveEvents,
  normalizeReplayComments,
  normalizeSeatPlayerNames,
  pruneArchiveByBudget,
  REPLAY_ARCHIVE_LIMIT,
  renameArchivedReplay,
  saveReplayArchive,
  toggleArchivedReplayFavorite,
  type ArchivedReplay,
} from '../lib/replayArchive'
import {
  cleanRoomCode,
  MAX_COMMENT_LENGTH,
  MAX_PLAYER_NAME_LENGTH,
  normalizeDisplayName,
  truncateGrapheme,
} from '../lib/text'
import { mergeOnlineTimeline } from '../game/onlineTimeline.ts'
import { teamOf } from '../game/pieces'
import {
  evaluateLayoutRisks,
  fromRelativeLayout,
  layoutErrorsForNodes,
  swapLayoutPieces,
  toRelativeLayout,
  validateLayout,
  type LayoutRisk,
  type RelativeLayout,
} from '../game/setup'
import {
  emptySetupHistory,
  layoutsEqual,
  pushSetupHistory,
  redoSetupHistory,
  undoSetupHistory,
  type SetupHistory,
} from '../game/setupEditing'
import type {
  GameState,
  Layout,
  MoveRecord,
  PieceMark,
  PlayerProfile,
  Seat,
  Settings,
  SetupValidationError,
  Team,
  VisibilityMode,
} from '../game/types'
import {
  AUTOSAVE_KEY,
  clearAutosave,
  clearTabAutosaveBackup,
  loadAutosave,
  loadTabAutosaveBackup,
  LOCAL_TURN_MS,
  MAX_MOVE_PATH_LENGTH,
  sanitizeGameState,
  saveAutosave,
  saveTabAutosaveBackup,
  type HandoffState,
  type LocalAutosave,
  type LocalAutosaveDraft,
} from '../lib/autosave'
import {
  createSavedLayoutEntry,
  LAYOUT_LIBRARY_LIMIT,
  overwriteSavedLayoutEntry,
  renameSavedLayoutEntry,
  touchSavedLayoutUsage,
} from '../lib/layoutLibrary'
import {
  downloadJson,
  loadProgress,
  loadProfiles,
  loadSavedLayouts,
  loadSettings,
  normalizeSettings,
  readFileJson,
  resetProgress as resetStoredProgress,
  saveProgress,
  saveProfiles,
  saveSavedLayouts,
  saveSettings,
  type SavedLayout,
} from '../lib/storage'
import {
  equipProgressItem,
  recordMatchProgress,
  type PlayerProgress,
} from '../lib/progress'
import { findUnlockItem, type UnlockId, type UnlockSlot } from '../content/unlocks'
import { playSound, type SoundKind, type SoundPlaybackSettings } from '../lib/sound'
import { nodesById } from '../game/board'
import {
  currentConnectionEpoch,
  detachRoom as detachNetRoom,
  forgetRoom,
  getOnlineName,
  getToken,
  leaveRoom as leaveNetRoom,
  rememberRoom,
  reconnect as reconnectNet,
  restoreSession,
  send as sendNet,
  setNetHandlers,
  setToken,
  type NetStatus,
} from '../net/client'
import {
  RULES_VERSION,
  type ChatMessage,
  type PlayerInfo,
  type RoomStatus,
  type RoomSummary,
  type SeatInfo,
  type Snapshot,
  type SpectatorInfo,
  type SwapRequest,
} from '../net/protocol'

export type Stage = 'setup' | 'play' | 'end'
export type ModalKind =
  | 'none'
  | 'settings'
  | 'help'
  | 'layouts'
  | 'result'
  | 'importLayout'
  | 'importReplay'
  | 'saveLayout'
  | 'draw'
  | 'swap'
  | 'leave'
  | 'online'
  | 'resume'
  | 'replays'
export type ReplayOrigin = 'live' | 'import' | 'archive'
export type { ReplayEvent } from '../game/replayAnalysis'
export type { HandoffState } from '../lib/autosave'
export interface BoardEffect {
  id: number
  kind: 'move' | 'capture' | 'boom' | 'flag'
  nodeId: string
}
// 设置弹窗会话快照：用于取消路径（明暗度 / 模式最终回到打开前）恢复暂停与计时状态
interface SettingsModalSnapshot {
  paused: boolean
  pausedAt: number | null
  turnStartedAt: number
  localModalPausedAt: number | null
  visibility: VisibilityMode
  mode: Settings['mode']
}

interface JunqiStore {
  stage: Stage
  settings: Settings
  profiles: PlayerProfile[]
  progress: PlayerProgress
  layouts: Record<Seat, Layout>
  confirmed: Record<Seat, boolean>
  setupSeat: Seat
  setupSelected: string | null
  setupErrors: SetupValidationError[]
  // 当前布阵方的撤销 / 重做栈、进入布阵时的基线与校验 / 风险聚焦节点
  setupHistory: SetupHistory
  setupBaseline: Layout | null
  setupFocusNode: string | null
  setupRisks: LayoutRisk[]
  lastDispatchSeat: Seat | null
  game: GameState | null
  timeline: GameState[]
  replayIndex: number | null
  // 复盘步进方向：只有向前查看时才播放棋子行走动画，后退直接定位
  replayForward: boolean
  replayOrigin: ReplayOrigin | null
  selected: string | null
  legalTargets: string[]
  perspective: Seat
  handoff: HandoffState | null
  // 设置弹窗内切换明暗度时暂存待创建的回合交接，等弹窗关闭后再生成
  pendingPlayHandoff: boolean
  // 打开设置弹窗时的初始暂停 / 明暗度 / 模式快照，关闭时据此判断是否属于取消路径
  settingsModalSnapshot: SettingsModalSnapshot | null
  strikes: Record<Seat, number>
  turnStartedAt: number
  // 仅单机/热座生效：本地暂停冻结回合计时与 AI 调度；联机沿用服务端计时
  paused: boolean
  pausedAt: number | null
  // AI 回合连续失败后的重试计数；成功走子 / 新对局 / 回合推进时清零
  aiRetryCount: number
  // 本地对局打开弹窗时冻结回合时钟的时间戳；关闭弹窗后平移 turnStartedAt 恢复剩余时间
  localModalPausedAt: number | null
  // 启动时读取到的本地未完成对局，等待玩家选择继续或放弃
  resumeCandidate: LocalAutosave | null
  // 检测到其他标签页写入的自动存档时存放其内容，供冲突选择弹窗对比与载入
  resumeShared: LocalAutosave | null
  drawRequester: Seat | null
  drawDeadline: number | null
  modal: ModalKind
  toast: string | null
  comments: Record<number, string>
  effect: BoardEffect | null
  autoPlay: boolean
  replaySpeed: ReplaySpeed
  // 最近对局归档库、当前正在查看的归档条目与导入复盘名称
  replayArchive: ArchivedReplay[]
  currentReplayId: string | null
  importedReplayName: string | null
  importedReplayFavorite: boolean
  // 复盘上下文独立使用的玩家名（归档 / 导入记录）；非复盘状态回退 profiles
  replayPlayerNames: string[] | null
  // 当前实时对局的实例标识，用于结算自动归档时防重复
  gameInstanceId: string | null
  // 每次真正推进新走子时递增，用于区分“相同走子内容的新一步”与同一份快照重广播
  moveSeq: number
  lastScores: Record<Seat, number> | null
  lastScoreNote: string | null
  savedLayouts: SavedLayout[]
  systemLogs: string[]
  // 复盘事件：跳过/超时/投降/逃跑/求和等非走子信息，按复盘步数归档
  replayEvents: ReplayEvent[]
  onlineConn: NetStatus
  onlineError: string | null
  // 当前联机会话对应的连接代次；退出 / 被接管后失效，用于拒绝旧房间的晚到快照
  onlineSessionEpoch: number | null
  // 显式退出联机后置位：阻止无代次的晚到快照重新拉回已退出的房间
  onlineRoomClosed: boolean
  roomId: string | null
  roomStatus: RoomStatus | null
  roomSeats: Array<SeatInfo | null>
  roomParticipants: PlayerInfo[]
  // 退出联机时恢复进入联机前的本地模式（单机 / 热座）
  onlineReturnMode: 'ai' | 'hotseat'
  mySeat: Seat | null
  hostSeat: Seat | null
  turnDeadline: number | null
  onlineVotes: Record<Seat, boolean | null>
  roomDuel: boolean
  swapRequest: SwapRequest | null
  restartVotes: Record<Seat, boolean>
  takeover: Record<Seat, boolean>
  roomList: RoomSummary[]
  roomSpectators: SpectatorInfo[]
  chatMessages: ChatMessage[]
  spectating: boolean
  // 暗棋背面标记：键为棋子唯一 ID，随棋子移动，仅本地可见
  marks: Record<string, PieceMark>

  newGame: () => void
  continueSavedGame: () => void
  continueSharedSavedGame: () => void
  abandonSavedGame: () => void
  togglePause: () => void
  randomizeSetup: () => void
  randomizeAllAndStart: () => void
  selectSetupNode: (nodeId: string) => void
  swapSetupNodes: (from: string, to: string) => void
  undoSetup: () => void
  redoSetup: () => void
  restoreSetupBaseline: () => void
  focusNextSetupIssue: () => void
  completeSetup: () => void
  cancelDispatch: () => void
  selectBoardNode: (nodeId: string) => void
  performMove: (to: string) => void
  runAiTurn: () => void
  passTurn: (reason: 'skip' | 'timeout') => void
  requestDraw: () => void
  acceptDraw: () => void
  declineDraw: (reason?: 'reject' | 'timeout') => void
  surrender: () => boolean
  dismissHandoff: () => void
  setPieceMark: (pieceId: string, mark: PieceMark | null) => void
  setPerspective: (seat: Seat) => void
  startReplay: () => void
  setReplayIndex: (index: number, options?: { keepAutoPlay?: boolean }) => void
  exitReplay: () => void
  setAutoPlay: (value: boolean) => void
  toggleAutoPlay: () => void
  setReplaySpeed: (speed: ReplaySpeed) => void
  saveCurrentReplayToLibrary: () => void
  renameReplayById: (id: string, name: string) => void
  toggleReplayFavorite: (id: string) => void
  deleteReplay: (id: string) => void
  openArchivedReplay: (id: string) => void
  exportReplayById: (id: string) => void
  setSettings: (patch: Partial<Settings>) => void
  updateName: (seat: Seat, name: string) => void
  resetStats: () => void
  equipUnlock: (seat: Seat, slot: UnlockSlot, id: UnlockId | null) => void
  resetCollection: () => void
  openModal: (modal: ModalKind) => void
  closeModal: () => void
  showToast: (message: string) => void
  saveLayoutToFile: (seat?: Seat) => void
  saveLayoutToLibrary: (name: string) => void
  applySavedLayout: (id: string) => void
  renameSavedLayout: (id: string, name: string) => void
  overwriteSavedLayout: (id: string) => void
  deleteSavedLayout: (id: string) => void
  importFile: (file: File, mode?: 'layout' | 'replay') => Promise<void>
  exportReplay: () => void
  addComment: (index: number, text: string) => void
  onlineCreate: (visibility: VisibilityMode) => void
  onlineJoin: (roomId: string) => void
  onlineSpectate: (roomId: string) => void
  refreshRooms: () => void
  onlineReconnect: () => void
  sendChat: (text: string) => void
  onlineLeave: () => void
  // 同令牌座位被其他标签页接管后的专用退出：只清理本页内存与连接，不写共享 localStorage、不播放失败音
  onlineExitReplaced: () => void
  onlineRename: (name: string) => void
  onlineSwap: (targetSeat: Seat) => void
  onlineSwapRespond: (accept: boolean) => void
  onlineVote: (agree: boolean) => void
  onlineTakeover: (seat: Seat, enabled: boolean) => void
  onlineRestart: () => void
  applyNetSnapshot: (snapshot: Snapshot, connectionEpoch?: number) => void
}

const emptyConfirmed = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })
const emptyStrikes = (): Record<Seat, number> => ({ 0: 0, 1: 0, 2: 0, 3: 0 })
const emptyVotes = (): Record<Seat, boolean | null> => ({ 0: null, 1: null, 2: null, 3: null })
const emptyReady = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })
const emptyRoomSeats = (): Array<SeatInfo | null> => [null, null, null, null]
const emptyRoomParticipants = (): PlayerInfo[] => []
const allConfirmed = (confirmed: Record<Seat, boolean>) =>
  confirmed[0] && confirmed[1] && confirmed[2] && confirmed[3]

// 新局 / 新房间 / 退出联机时统一重置复盘附属状态，避免评论、标记、导入名与归档指针跨局残留
const freshReplayPatch = () => ({
  comments: {} as Record<number, string>,
  replayIndex: null as number | null,
  replayOrigin: null as ReplayOrigin | null,
  replayEvents: [] as ReplayEvent[],
  replayPlayerNames: null as string[] | null,
  currentReplayId: null as string | null,
  importedReplayName: null as string | null,
  importedReplayFavorite: false,
  marks: {} as Record<string, PieceMark>,
  autoPlay: false,
  replaySpeed: DEFAULT_REPLAY_SPEED,
})

// 本地对局（单机 / 热座）回合时钟是否正在运行
const localClockRunning = (state: JunqiStore): boolean =>
  state.settings.mode !== 'online' &&
  state.stage === 'play' &&
  state.game !== null &&
  state.game.winner === null &&
  state.replayIndex === null &&
  !state.handoff &&
  !state.paused

// 关闭弹窗时按冻结时长平移回合起点，保证返回后从原剩余秒数继续
const localClockResumePatch = (
  state: JunqiStore,
  now = Date.now(),
): Partial<Pick<JunqiStore, 'localModalPausedAt' | 'turnStartedAt'>> => {
  if (state.localModalPausedAt === null) return {}
  if (state.paused) return { localModalPausedAt: null }
  return {
    localModalPausedAt: null,
    turnStartedAt: state.turnStartedAt + Math.max(0, now - state.localModalPausedAt),
  }
}

const playHandoffFor = (settings: Settings, seat: Seat): HandoffState | null =>
  settings.mode === 'ai' || settings.mode === 'online' || settings.visibility === 'open'
    ? null
    : { seat, kind: 'play' }

// 单机模式下电脑执其余三家，已在开局时自动布阵并确认
const setupConfirmedFor = (settings: Settings): Record<Seat, boolean> =>
  settings.mode === 'ai'
    ? { 0: false, 1: true, 2: true, 3: true }
    : emptyConfirmed()

const setupSessionFor = (seat: Seat, layout: Layout | undefined) => ({
  setupHistory: emptySetupHistory(),
  setupBaseline: layout ? { ...layout } : null,
  setupFocusNode: null as string | null,
  setupRisks: layout ? evaluateLayoutRisks(seat, layout) : ([] as LayoutRisk[]),
})

const localStateAfterOnlineExit = (state: JunqiStore, settings: Settings) => {
  const layouts = createAiGameLayouts()
  return {
    settings,
    stage: 'setup' as const,
    layouts,
    ...freshReplayPatch(),
    // 联机昵称只存在于房间快照里，退出后恢复本地保存的昵称
    profiles: loadProfiles(),
    confirmed: setupConfirmedFor(settings),
    setupSeat: 0 as Seat,
    setupSelected: null,
    setupErrors: [],
    ...setupSessionFor(0, layouts[0]),
    lastDispatchSeat: null,
    game: null,
    timeline: [],
    selected: null,
    legalTargets: [],
    perspective: 0 as Seat,
    handoff: null,
    pendingPlayHandoff: false,
    strikes: emptyStrikes(),
    turnStartedAt: Date.now(),
    drawRequester: null,
    drawDeadline: null,
    modal: 'none' as const,
    toast: null,
    effect: null,
    lastScores: null,
    lastScoreNote: null,
    paused: false,
    pausedAt: null,
    aiRetryCount: 0,
    localModalPausedAt: null,
    onlineConn: 'idle' as const,
    onlineError: null,
    onlineSessionEpoch: null,
    onlineRoomClosed: true,
    roomId: null,
    roomStatus: null,
    roomSeats: emptyRoomSeats(),
    roomParticipants: emptyRoomParticipants(),
    mySeat: null,
    hostSeat: null,
    turnDeadline: null,
    onlineVotes: emptyVotes(),
    roomDuel: false,
    swapRequest: null,
    restartVotes: emptyReady(),
    takeover: emptyReady(),
    roomSpectators: [],
    chatMessages: [],
    spectating: false,
    systemLogs: [...state.systemLogs, '已退出联机房间'],
  }
}

const isSetupEditable = (
  state: Pick<
    JunqiStore,
    'stage' | 'settings' | 'handoff' | 'roomStatus' | 'mySeat' | 'setupSeat' | 'confirmed'
  >,
): boolean => {
  if (state.stage !== 'setup' || state.handoff) return false
  if (state.settings.mode === 'ai') return state.setupSeat === HUMAN_SEAT
  if (state.settings.mode === 'online') {
    return (
      state.roomStatus === 'setup' &&
      state.mySeat !== null &&
      state.mySeat === state.setupSeat &&
      !state.confirmed[state.mySeat]
    )
  }
  return true
}

export interface SetupIssue {
  nodeId: string
  message: string
}

// 校验错误与阵型风险共享同一套定位列表：有硬性错误时只定位错误，否则定位风险
export const collectSetupIssues = (
  errors: SetupValidationError[],
  risks: LayoutRisk[],
): SetupIssue[] => {
  const source = errors.length > 0
    ? errors.map((error) => ({ message: error.message, nodeIds: error.nodeIds }))
    : risks.map((risk) => ({ message: risk.message, nodeIds: risk.nodeIds }))
  const seen = new Set<string>()
  const issues: SetupIssue[] = []
  for (const item of source) {
    for (const nodeId of item.nodeIds) {
      if (seen.has(nodeId)) continue
      seen.add(nodeId)
      issues.push({ nodeId, message: item.message })
    }
  }
  return issues
}

const firstErrorWithNodes = (errors: SetupValidationError[]) =>
  errors.find((error) => error.nodeIds.length > 0) ?? null

const setupLayoutUpdate = (
  state: JunqiStore,
  seat: Seat,
  nextLayout: Layout,
  history: SetupHistory,
) => ({
  layouts: { ...state.layouts, [seat]: nextLayout },
  setupHistory: history,
  setupErrors: validateLayout(seat, nextLayout),
  setupRisks: evaluateLayoutRisks(seat, nextLayout),
  setupSelected: null as string | null,
  setupFocusNode: null as string | null,
})

const commitSetupLayout = (state: JunqiStore, nextLayout: Layout) => {
  const seat = state.setupSeat
  const history = pushSetupHistory(state.setupHistory, state.layouts[seat], nextLayout)
  const patch = setupLayoutUpdate(state, seat, nextLayout, history)
  // 修改后若产生硬性校验错误，立即把关注点落到第一处问题棋子
  const first = firstErrorWithNodes(patch.setupErrors)
  return {
    ...patch,
    setupFocusNode: first?.nodeIds[0] ?? null,
  }
}

const seatName = (profiles: PlayerProfile[], seat: Seat) =>
  profiles.find((profile) => profile.seat === seat)?.name ?? `玩家${seat + 1}`

// 复盘（导入 / 归档）场景下阵型以首帧快照为准；实时对局使用当前本地布阵
const currentLayoutForSeat = (
  state: Pick<JunqiStore, 'replayOrigin' | 'timeline' | 'layouts'>,
  seat: Seat,
): Layout => {
  const layout: Layout = {}
  if (
    (state.replayOrigin === 'import' || state.replayOrigin === 'archive') &&
    state.timeline[0]
  ) {
    for (const [nodeId, piece] of Object.entries(state.timeline[0].board)) {
      if (piece?.owner === seat) layout[nodeId] = piece.type
    }
    return layout
  }
  Object.assign(layout, state.layouts[seat] ?? {})
  return layout
}

// 复盘展示名：归档 / 导入记录优先，否则回退本地 profiles
const replayDisplayNames = (state: JunqiStore): string[] =>
  state.replayPlayerNames ?? state.profiles.map((profile) => profile.name)

let effectCounter = 0
let toastTimer: ReturnType<typeof setTimeout> | undefined
let effectTimer: number | undefined
let aiTurnInFlight: { game: GameState; key: string } | null = null
let gameInstanceCounter = 0
const nextGameInstanceId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${(gameInstanceCounter += 1)}`

const initialProfiles = loadProfiles()
const TAB_ID_KEY = 'junqi.tab.id'
let memoryTabId: string | null = null
const getTabId = (): string => {
  if (memoryTabId) return memoryTabId
  try {
    const stored = sessionStorage.getItem(TAB_ID_KEY)
    if (stored) {
      memoryTabId = stored
      return stored
    }
    const next = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    sessionStorage.setItem(TAB_ID_KEY, next)
    memoryTabId = next
    return next
  } catch {
    memoryTabId = `tab-mem-${Math.random().toString(36).slice(2, 10)}`
    return memoryTabId
  }
}

const initialSettings = loadSettings()
const initialTabId = getTabId()
const initialSharedAutosave = initialSettings.mode === 'online' ? null : loadAutosave()
const initialTabAutosave = initialSettings.mode === 'online' ? null : loadTabAutosaveBackup()
const sharedAutosaveFromOtherTab = Boolean(
  initialSharedAutosave?.ownerTabId && initialSharedAutosave.ownerTabId !== initialTabId,
)
const initialResumeShared = sharedAutosaveFromOtherTab ? initialSharedAutosave : null
const initialAutosave = sharedAutosaveFromOtherTab
  ? initialTabAutosave
  : (initialSharedAutosave ?? initialTabAutosave)

const buildResumePatch = (state: JunqiStore, saved: LocalAutosave) => {
  const nextSettings = normalizeSettings({
    ...state.settings,
    ...saved.battleSettings,
  })
  saveSettings(nextSettings)
  const now = Date.now()
  const elapsed = Math.max(0, Math.min(LOCAL_TURN_MS, LOCAL_TURN_MS - saved.turnRemainingMs))
  const paused = saved.paused && !saved.handoff
  syncReplayEventCounter(saved.replayEvents)
  return {
    paused,
    patch: {
      settings: nextSettings,
      stage: 'play' as const,
      layouts: saved.layouts,
      confirmed: { 0: true, 1: true, 2: true, 3: true },
      setupSeat: HUMAN_SEAT,
      setupSelected: null,
      setupErrors: [],
      lastDispatchSeat: null,
      game: saved.game,
      timeline: saved.timeline,
      replayIndex: null,
      replayForward: false,
      replayOrigin: null,
      replaySpeed: DEFAULT_REPLAY_SPEED,
      currentReplayId: null,
      importedReplayName: null,
      importedReplayFavorite: false,
      replayPlayerNames: null,
      gameInstanceId: nextGameInstanceId('resume'),
      selected: null,
      legalTargets: [],
      perspective: saved.perspective,
      handoff: saved.handoff,
      strikes: saved.strikes,
      turnStartedAt: now - elapsed,
      paused,
      pausedAt: paused ? now : null,
      aiRetryCount: 0,
      localModalPausedAt: null,
      resumeCandidate: null,
      resumeShared: null,
      drawRequester: null,
      drawDeadline: null,
      modal: 'none' as const,
      comments: {},
      effect: null,
      autoPlay: false,
      lastScores: null,
      lastScoreNote: null,
      systemLogs: saved.systemLogs,
      replayEvents: saved.replayEvents,
      marks: saved.marks,
    },
  }
}
const initialLayouts = createAiGameLayouts()

const startPartial = (
  layouts: Record<Seat, Layout>,
  settings: Settings,
  profiles: PlayerProfile[],
  systemLogs: string[],
) => {
  const game = createGame(layouts)
  return {
    game,
    timeline: [cloneGame(game)],
    ...freshReplayPatch(),
    stage: 'play' as Stage,
    confirmed: { 0: true, 1: true, 2: true, 3: true } as Record<Seat, boolean>,
    handoff: playHandoffFor(settings, 0),
    perspective: 0 as Seat,
    lastDispatchSeat: null,
    gameInstanceId: nextGameInstanceId('local'),
    selected: null,
    legalTargets: [] as string[],
    setupSelected: null,
    setupErrors: [] as SetupValidationError[],
    strikes: emptyStrikes(),
    turnStartedAt: Date.now(),
    paused: false,
    pausedAt: null,
    aiRetryCount: 0,
    drawRequester: null,
    drawDeadline: null,
    modal: 'none' as ModalKind,
    lastScores: null,
    lastScoreNote: null,
    systemLogs: [...systemLogs, `对局开始，由 ${profiles[0].name} 先走`],
  }
}

const winnerLabel = (winner: 0 | 1 | 'draw', profiles: PlayerProfile[]) => {
  if (winner === 'draw') return '连续70步无吃子，判和棋'
  const names = winner === 0 ? [0, 2] : [1, 3]
  return `${seatName(profiles, names[0] as Seat)}、${seatName(profiles, names[1] as Seat)} 一方获胜`
}

// 结算进度归属：单机记在人类座位，联机记在本人座位（旁观不记），热座记在当前视角。
const progressViewerSeat = (
  state: Pick<JunqiStore, 'settings' | 'mySeat' | 'perspective'>,
): Seat | null => {
  if (state.settings.mode === 'ai') return HUMAN_SEAT
  if (state.settings.mode === 'online') return state.mySeat
  return state.perspective
}

const unlockToastMessage = (ids: UnlockId[]): string => {
  const names = ids
    .map((id) => findUnlockItem(id)?.name)
    .filter((name): name is string => Boolean(name))
  return names.length > 0 ? `新解锁：${names.join('、')}` : ''
}

// 结算 / 自动归档等路径在同步流程内还会弹解锁提示：把存储失败提示延后到下一拍，
// 与已有 toast 合并，避免被随后同步调用的提示覆盖而静默丢失
const notifyStorageFailureLater = (message: string) => {
  const deliver = () => {
    const state = useJunqi.getState()
    const existing = state.toast
    const combined =
      existing && existing !== message && !existing.includes(message)
        ? `${existing} · ${message}`
        : message
    state.showToast(combined)
  }
  if (typeof window === 'undefined') {
    queueMicrotask(deliver)
    return
  }
  window.setTimeout(deliver, 0)
}

const finishedProgress = (
  progress: PlayerProgress,
  viewerSeat: Seat | null,
  winner: Team | 'draw' | null,
  timeline: GameState[],
  teams: GameState['teams'],
) => {
  const result = recordMatchProgress(progress, {
    viewerSeat,
    winner,
    timeline,
    teams,
  })
  const saved =
    result.progress === progress ? true : saveProgress(result.progress)
  if (!saved) notifyStorageFailureLater('本机存储空间不足，收藏进度未保存')
  return { ...result, saved }
}

// 对局结束后的公共状态：计分、战绩、结算弹窗、最终时间线与收藏进度
const finishedState = (
  next: GameState,
  profiles: PlayerProfile[],
  logs: string[],
  nextTimeline: GameState[],
  progress: PlayerProgress,
  viewerSeat: Seat | null,
) => {
  const winner = next.winner
  if (winner === null) return { patch: {}, newlyUnlocked: [] as UnlockId[] }
  const { scores, note } = computeScores(winner, next.moveCount)
  const nextProfiles = profiles.map((profile) => {
    const isWinnerTeam = winner !== 'draw' && teamOf(profile.seat) === winner
    return {
      ...profile,
      score: profile.score + scores[profile.seat],
      games: profile.games + 1,
      wins: profile.wins + (isWinnerTeam ? 1 : 0),
    }
  })
  const profilesSaved = saveProfiles(nextProfiles)
  if (!profilesSaved) notifyStorageFailureLater('本机存储空间不足，战绩未保存')
  const progressResult = finishedProgress(
    progress,
    viewerSeat,
    winner,
    nextTimeline,
    next.teams,
  )
  return {
    patch: {
      game: next,
      timeline: nextTimeline,
      profiles: profilesSaved ? nextProfiles : profiles,
      progress: progressResult.saved ? progressResult.progress : progress,
      stage: 'end' as Stage,
      selected: null,
      legalTargets: [] as string[],
      handoff: null,
      effect: null,
      modal: 'result' as ModalKind,
      lastScores: profilesSaved ? scores : null,
      lastScoreNote: profilesSaved ? note : null,
      systemLogs: [
        ...logs,
        `${winner === 'draw' ? '本局和棋' : winnerLabel(winner, nextProfiles)}。${note}`,
      ],
      drawRequester: null,
      drawDeadline: null,
      localModalPausedAt: null,
    },
    newlyUnlocked: progressResult.saved ? progressResult.newlyUnlocked : [],
  }
}

let replayEventCounter = 0
const syncReplayEventCounter = (events: ReplayEvent[]) => {
  for (const event of events) {
    if (Number.isInteger(event.id) && event.id > replayEventCounter) {
      replayEventCounter = event.id
    }
  }
}
// 战斗过程中的非走子事件归入当前复盘步，供复盘战报按步展示
// meta 为已知的结构化 seat/kind；缺省时回退到改进后的文本推断（兼容旧昵称含关键词的场景）
const appendReplayEvents = (
  events: ReplayEvent[],
  step: number,
  lines: string[],
  profiles?: readonly PlayerProfile[],
  meta?: ReadonlyArray<{ kind?: ReplayEventKind; seat?: Seat | null }>,
): ReplayEvent[] => {
  const valid = lines
    .map((line, index) => ({ text: line.trim(), meta: meta?.[index] }))
    .filter((entry) => Boolean(entry.text))
  if (!valid.length) return events
  const names = profiles?.map((profile) => profile.name) ?? []
  return [
    ...events,
    ...valid.map(({ text, meta: itemMeta }) => {
      const source = { text, kind: itemMeta?.kind, seat: itemMeta?.seat }
      const kind = resolveReplayEventKind(source, names)
      const seat = resolveReplayEventSeat(source, names)
      const event: ReplayEvent = {
        id: (replayEventCounter += 1),
        step: Math.max(0, step),
        text,
        kind,
      }
      if (seat !== null) event.seat = seat
      return event
    }),
  ]
}

// 本地事件的结构化归属：首条为主行动（跳过 / 求和 / 投降 / 判负），其余为出局播报
const replayEventMetaFor = (
  lines: readonly string[],
  primary: { seat: Seat | null; kind: ReplayEventKind },
  eliminatedSeats?: readonly Seat[],
): Array<{ kind: ReplayEventKind; seat?: Seat | null }> =>
  lines.map((_, index) =>
    index === 0
      ? primary
      : { kind: 'eliminate' as ReplayEventKind, seat: eliminatedSeats?.[index - 1] },
  )

const soundForOutcome = (record: MoveRecord | null): SoundKind => {
  if (!record) return 'move'
  // 军旗被夺（包括炸弹与军旗同归于尽）优先于炸弹、司令阵亡等其他战斗音
  if (record.outcome === 'flagCaptured' || record.flagDown || record.capturedType === 'flag') {
    return 'dead'
  }
  // 司令阵亡时军旗亮出，播放亮旗音
  if (record.commanderDown) return 'showflag'
  if (record.outcome === 'bothDie') return 'boom'
  if (record.outcome === 'attackerWins') return 'capture'
  if (record.outcome === 'defenderWins') return 'fail'
  return 'move'
}

// 军旗被夺 / 炸毁的一方已经会播放淘汰音，避免重复计数
const flagOwnerOfRecord = (record: MoveRecord | null): Seat | null =>
  record && (record.outcome === 'flagCaptured' || record.flagDown || record.capturedType === 'flag')
    ? record.capturedOwner
    : null

const MOVE_TICK_MS = 75

// 走子音按实际经过的落点数量逐格播放；吃子/被吃时先走完再播放战斗音。
// 步数按棋盘节点数封顶（data#5）：即使历史数据残留超长 path，也不会按其长度批量创建定时器。
const playOutcomeSound = (game: GameState, sound: SoundPlaybackSettings) => {
  const record = game.record
  if (!record) {
    playSound('move', sound)
    return
  }
  const steps = Math.min(
    MAX_MOVE_PATH_LENGTH,
    Math.max(1, (game.lastMove?.path?.length ?? 2) - 1),
  )
  playSound('move', sound)
  for (let index = 1; index < steps; index += 1) {
    window.setTimeout(() => playSound('move', sound), index * MOVE_TICK_MS)
  }
  if (record.outcome !== 'move') {
    window.setTimeout(
      () => playSound(soundForOutcome(record), sound),
      (steps - 1) * MOVE_TICK_MS + 30,
    )
  }
}

// 无棋可走淘汰时，等走子动画和战斗音结束后再播放淘汰音
const eliminationSoundDelay = (game: GameState): number => {
  const steps = Math.min(
    MAX_MOVE_PATH_LENGTH,
    Math.max(1, (game.lastMove?.path?.length ?? 2) - 1),
  )
  return (steps - 1) * MOVE_TICK_MS + 40
}

const effectForOutcome = (record: MoveRecord | null): BoardEffect['kind'] => {
  if (!record) return 'move'
  if (record.outcome === 'bothDie') return 'boom'
  if (record.outcome === 'flagCaptured') return 'flag'
  if (record.outcome === 'attackerWins' || record.outcome === 'defenderWins') return 'capture'
  return 'move'
}

export const useJunqi = create<JunqiStore>((set, get) => ({
  stage: 'setup',
  settings: initialSettings,
  profiles: initialProfiles,
  progress: loadProgress(),
  layouts: initialLayouts,
  confirmed: setupConfirmedFor(initialSettings),
  setupSeat: 0,
  setupSelected: null,
  setupErrors: [],
  ...setupSessionFor(0, initialLayouts[0]),
  lastDispatchSeat: null,
  game: null,
  timeline: [],
  replayIndex: null,
  replayForward: false,
  replayOrigin: null,
  selected: null,
  legalTargets: [],
  perspective: 0,
  handoff: null,
  pendingPlayHandoff: false,
  settingsModalSnapshot: null,
  strikes: emptyStrikes(),
  turnStartedAt: Date.now(),
  paused: false,
  pausedAt: null,
  aiRetryCount: 0,
  localModalPausedAt: null,
  resumeCandidate: initialAutosave,
  resumeShared: initialResumeShared,
  drawRequester: null,
  drawDeadline: null,
  modal: initialAutosave || initialResumeShared ? 'resume' : 'none',
  toast: null,
  comments: {},
  effect: null,
  autoPlay: false,
  replaySpeed: DEFAULT_REPLAY_SPEED,
  replayArchive: loadReplayArchive(),
  currentReplayId: null,
  importedReplayName: null,
  importedReplayFavorite: false,
  replayPlayerNames: null,
  gameInstanceId: null,
  moveSeq: 0,
  lastScores: null,
  lastScoreNote: null,
  savedLayouts: loadSavedLayouts(),
  systemLogs: ['欢迎来到四国军棋 · 角色版', '新的一局开始，请依次布阵'],
  replayEvents: [],
  onlineConn: 'idle',
  onlineError: null,
  onlineSessionEpoch: null,
  onlineRoomClosed: false,
  roomId: null,
  roomStatus: null,
  roomSeats: emptyRoomSeats(),
  roomParticipants: emptyRoomParticipants(),
  onlineReturnMode: 'hotseat',
  mySeat: null,
  hostSeat: null,
  turnDeadline: null,
  onlineVotes: emptyVotes(),
  roomDuel: false,
  swapRequest: null,
  restartVotes: emptyReady(),
  takeover: emptyReady(),
  roomList: [],
  roomSpectators: [],
  chatMessages: [],
  spectating: false,
  marks: {},

  newGame: () => {
    const current = get()
    if (current.settings.mode === 'online') {
      current.onlineRestart()
      return
    }
    const settings = current.settings
    const aiMode = settings.mode === 'ai'
    clearAutosave()
    clearTabAutosaveBackup()
    // 新开局沿用上一局阵型；单机模式只重新生成电脑三家，玩家阵型保留
    const layouts = aiMode ? replaceAiSeats(current.layouts) : current.layouts
    set({
      stage: 'setup',
      layouts,
      marks: {},
      confirmed: setupConfirmedFor(settings),
      setupSeat: HUMAN_SEAT,
      setupSelected: null,
      setupErrors: [],
      ...setupSessionFor(HUMAN_SEAT, layouts[HUMAN_SEAT]),
      lastDispatchSeat: null,
      game: null,
      timeline: [],
      replayIndex: null,
      replayOrigin: null,
      replaySpeed: DEFAULT_REPLAY_SPEED,
      currentReplayId: null,
      importedReplayName: null,
      importedReplayFavorite: false,
      replayPlayerNames: null,
      gameInstanceId: null,
      autoPlay: false,
      replayEvents: [],
      selected: null,
      legalTargets: [],
      perspective: 0,
      handoff: null,
      pendingPlayHandoff: false,
      strikes: emptyStrikes(),
      turnStartedAt: Date.now(),
      drawRequester: null,
      drawDeadline: null,
      modal: 'none',
      comments: {},
      effect: null,
      lastScores: null,
      lastScoreNote: null,
      paused: false,
      pausedAt: null,
      aiRetryCount: 0,
      localModalPausedAt: null,
      systemLogs: [
        aiMode
          ? '新的一局开始，你的阵型已保留，电脑已重新布阵'
          : '新的一局开始，已保留上一局布阵，请确认或调整',
      ],
    })
  },

  continueSavedGame: () => {
    const state = get()
    const saved = state.resumeCandidate
    if (!saved) {
      set({ modal: 'none', localModalPausedAt: null })
      return
    }
    const { patch, paused } = buildResumePatch(state, saved)
    set(patch)
    get().showToast(paused ? '已恢复上局，当前处于暂停' : '已继续上局')
  },

  continueSharedSavedGame: () => {
    const state = get()
    const saved = state.resumeShared
    if (!saved) return
    clearTabAutosaveBackup()
    const { patch, paused } = buildResumePatch(state, saved)
    set(patch)
    get().showToast(paused ? '已载入其他标签页存档（已暂停）' : '已载入其他标签页存档')
  },

  abandonSavedGame: () => {
    const state = get()
    if (state.resumeShared) {
      // 冲突场景只放弃本标签页自己的备用存档，不清除其他标签页写入的公共存档
      clearTabAutosaveBackup()
      set({
        resumeCandidate: null,
        resumeShared: null,
        modal: 'none',
        localModalPausedAt: null,
      })
      return
    }
    clearAutosave()
    clearTabAutosaveBackup()
    set({ resumeCandidate: null, resumeShared: null, modal: 'none', localModalPausedAt: null })
  },

  togglePause: () => {
    const state = get()
    if (
      state.settings.mode === 'online' ||
      state.stage !== 'play' ||
      !state.game ||
      state.game.winner !== null ||
      state.replayIndex !== null ||
      state.handoff ||
      state.modal !== 'none'
    ) {
      return
    }
    const now = Date.now()
    if (!state.paused) {
      set({ paused: true, pausedAt: now, selected: null, legalTargets: [] })
      return
    }
    const pausedAt = state.pausedAt ?? now
    const elapsed = Math.max(0, Math.min(LOCAL_TURN_MS, pausedAt - state.turnStartedAt))
    set({
      paused: false,
      pausedAt: null,
      turnStartedAt: now - elapsed,
      selected: null,
      legalTargets: [],
    })
  },

  randomizeSetup: () => {
    const state = get()
    if (!isSetupEditable(state)) return
    const { setupSeat, settings } = state
    const nextLayout = createAiLayout(setupSeat)
    set(commitSetupLayout(state, nextLayout))
    playSound('move', settings)
  },

  randomizeAllAndStart: () => {
    const { settings, profiles, systemLogs } = get()
    const layouts = createAiGameLayouts()
    set({
      layouts,
      ...startPartial(layouts, settings, profiles, [...systemLogs, '四家已随机布阵']),
    })
    playSound('begin', settings)
  },

  selectSetupNode: (nodeId) => {
    const state = get()
    if (!isSetupEditable(state) || state.modal !== 'none') return
    const { setupSeat, layouts, setupSelected, settings } = state
    const node = nodesById[nodeId]
    if (!node || node.seat !== setupSeat) return
    const layout = layouts[setupSeat]
    if (!layout[nodeId]) return
    const matchedError = state.setupErrors.find((error) => error.nodeIds.includes(nodeId))
    if (matchedError) {
      set({ setupFocusNode: nodeId })
      get().showToast(matchedError.message)
    } else if (state.setupFocusNode && state.setupFocusNode !== setupSelected) {
      set({ setupFocusNode: null })
    }
    if (!setupSelected) {
      set({ setupSelected: nodeId })
      playSound('select', settings)
      return
    }
    if (setupSelected === nodeId) {
      set({ setupSelected: null })
      return
    }
    get().swapSetupNodes(setupSelected, nodeId)
  },

  swapSetupNodes: (from, to) => {
    const state = get()
    if (!isSetupEditable(state) || state.modal !== 'none') return
    const { setupSeat, layouts, settings } = state
    const fromNode = nodesById[from]
    const toNode = nodesById[to]
    if (!fromNode || !toNode || fromNode.seat !== setupSeat || toNode.seat !== setupSeat) return
    const layout = layouts[setupSeat]
    if (!layout[from] || !layout[to]) return
    const nextLayout = swapLayoutPieces(layout, from, to)
    if (layoutsEqual(layout, nextLayout)) {
      set({ setupSelected: null })
      return
    }
    set(commitSetupLayout(state, nextLayout))
    playSound('move', settings)
    const errors = get().setupErrors
    if (errors.length) get().showToast(errors[0].message)
  },

  undoSetup: () => {
    const state = get()
    if (!isSetupEditable(state)) return
    const currentLayout = state.layouts[state.setupSeat]
    const result = undoSetupHistory(state.setupHistory, currentLayout)
    if (!result) return
    set(setupLayoutUpdate(state, state.setupSeat, result.layout, result.history))
    playSound('select', state.settings)
    get().showToast('已撤销上一步布阵')
  },

  redoSetup: () => {
    const state = get()
    if (!isSetupEditable(state)) return
    const currentLayout = state.layouts[state.setupSeat]
    const result = redoSetupHistory(state.setupHistory, currentLayout)
    if (!result) return
    set(setupLayoutUpdate(state, state.setupSeat, result.layout, result.history))
    playSound('select', state.settings)
    get().showToast('已重做布阵')
  },

  restoreSetupBaseline: () => {
    const state = get()
    if (!isSetupEditable(state) || !state.setupBaseline) return
    const currentLayout = state.layouts[state.setupSeat]
    if (layoutsEqual(currentLayout, state.setupBaseline)) return
    set(commitSetupLayout(state, { ...state.setupBaseline }))
    playSound('move', state.settings)
    get().showToast('已恢复进入布阵时的阵型')
  },

  focusNextSetupIssue: () => {
    const state = get()
    if (state.stage !== 'setup' || state.handoff) return
    const issues = collectSetupIssues(state.setupErrors, state.setupRisks)
    if (issues.length === 0) {
      if (state.setupErrors.length > 0) get().showToast(state.setupErrors[0].message)
      return
    }
    const currentIndex = issues.findIndex((issue) => issue.nodeId === state.setupFocusNode)
    const next = issues[(currentIndex + 1) % issues.length]
    set({ setupFocusNode: next.nodeId })
    get().showToast(next.message)
  },

  completeSetup: () => {
    const current = get()
    if (current.settings.mode === 'online') {
      const { mySeat, roomStatus, confirmed, layouts } = current
      if (roomStatus !== 'setup' || mySeat === null || confirmed[mySeat]) return
      const onlineErrors = validateLayout(mySeat, layouts[mySeat])
      if (onlineErrors.length) {
        const first = firstErrorWithNodes(onlineErrors)
        set({ setupErrors: onlineErrors, setupFocusNode: first?.nodeIds[0] ?? null })
        get().showToast(first?.message ?? onlineErrors[0].message)
        return
      }
      const risks = evaluateLayoutRisks(mySeat, layouts[mySeat])
      sendNet({ type: 'layout', layout: layouts[mySeat] })
      set({
        confirmed: { ...confirmed, [mySeat]: true },
        setupSelected: null,
        setupErrors: [],
        setupHistory: emptySetupHistory(),
        setupBaseline: null,
        setupFocusNode: null,
        setupRisks: [],
      })
      playSound('dispatch', current.settings)
      get().showToast(
        risks.length > 0
          ? `存在 ${risks.length} 项阵型风险，已提交阵型`
          : '阵型已提交，等待其他玩家',
      )
      return
    }
    if (!isSetupEditable(current)) return
    const { setupSeat, layouts, confirmed, settings, profiles, systemLogs, perspective } = current
    const errors = validateLayout(setupSeat, layouts[setupSeat])
    if (errors.length) {
      const first = firstErrorWithNodes(errors)
      set({ setupErrors: errors, setupFocusNode: first?.nodeIds[0] ?? null })
      get().showToast(first?.message ?? errors[0].message)
      return
    }
    const risks = evaluateLayoutRisks(setupSeat, layouts[setupSeat])
    const riskToast = risks.length > 0 ? `存在 ${risks.length} 项阵型风险，已继续调度` : ''
    const nextConfirmed = { ...confirmed, [setupSeat]: true }
    const logLine = `${seatName(profiles, setupSeat)} 完成布阵`
    playSound('dispatch', settings)

    if (allConfirmed(nextConfirmed)) {
      set(startPartial(layouts, settings, profiles, [...systemLogs, logLine]))
      if (riskToast) get().showToast(riskToast)
      window.setTimeout(() => playSound('begin', settings), 320)
      return
    }

    const nextSeat = ((setupSeat + 1) % 4) as Seat
    set({
      confirmed: nextConfirmed,
      setupSeat: nextSeat,
      ...setupSessionFor(nextSeat, layouts[nextSeat]),
      lastDispatchSeat: setupSeat,
      setupSelected: null,
      setupErrors: [],
      handoff: { seat: nextSeat, kind: 'setup' } as HandoffState,
      perspective: settings.autoRotate ? nextSeat : perspective,
      systemLogs: [...systemLogs, logLine],
    })
    if (riskToast) get().showToast(riskToast)
  },

  cancelDispatch: () => {
    const current = get()
    if (current.settings.mode === 'online') {
      if (
        current.roomStatus !== 'setup' ||
        current.mySeat === null ||
        !current.confirmed[current.mySeat]
      ) {
        return
      }
      sendNet({ type: 'cancel-layout' })
      return
    }
    const { stage, lastDispatchSeat, confirmed, settings, perspective, profiles, systemLogs, layouts } = current
    if (stage !== 'setup' || lastDispatchSeat === null) return
    const seat = lastDispatchSeat
    set({
      confirmed: { ...confirmed, [seat]: false },
      setupSeat: seat,
      ...setupSessionFor(seat, layouts[seat]),
      lastDispatchSeat: null,
      handoff: null,
      setupSelected: null,
      setupErrors: [],
      perspective: settings.autoRotate ? seat : perspective,
      systemLogs: [...systemLogs, `${seatName(profiles, seat)} 取消调度`],
    })
    get().showToast(`${seatName(profiles, seat)} 已取消调度`)
  },

  selectBoardNode: (nodeId) => {
    const { stage, game, replayIndex, handoff, selected, legalTargets, settings, paused, modal } =
      get()
    if (
      stage !== 'play' ||
      !game ||
      replayIndex !== null ||
      handoff ||
      game.winner !== null ||
      modal !== 'none'
    ) {
      return
    }
    if (settings.mode !== 'online' && paused) return
    // 电脑回合锁定玩家输入
    if (settings.mode === 'ai' && game.turn !== HUMAN_SEAT) return
    if (settings.mode === 'online') {
      const online = get()
      if (online.roomStatus !== 'play' || online.mySeat === null || game.turn !== online.mySeat) {
        return
      }
    }

    if (selected && legalTargets.includes(nodeId)) {
      get().performMove(nodeId)
      return
    }
    if (selected === nodeId) {
      set({ selected: null, legalTargets: [] })
      return
    }

    const piece = game.board[nodeId]
    if (piece && piece.owner === game.turn) {
      const moves = getLegalMoves(game, nodeId)
      set({ selected: nodeId, legalTargets: moves.map((move) => move.to) })
      playSound('select', settings)
      if (moves.length === 0) get().showToast('该棋子当前不能移动')
    } else {
      set({ selected: null, legalTargets: [] })
    }
  },

  performMove: (to) => {
    const state = get()
    const { game, selected, replayIndex, settings, profiles, timeline, systemLogs, replayEvents, modal } =
      state
    if (!game || !selected || replayIndex !== null || modal !== 'none') return
    if (!state.legalTargets.includes(to)) return

    // 联机模式只发送走子意图，由服务端权威校验并广播新局面
    if (settings.mode === 'online') {
      if (state.roomStatus !== 'play' || state.mySeat === null || game.turn !== state.mySeat) {
        return
      }
      sendNet({ type: 'move', from: selected, to })
      set({ selected: null, legalTargets: [] })
      return
    }
    if (state.paused) return

    const path = findMovePath(game, selected, to)
    const result = applyMove(game, { from: selected, to, path })
    const next = result.state
    const nextTimeline = [...timeline, cloneGame(next)]
    const effect: BoardEffect = {
      id: (effectCounter += 1),
      kind: effectForOutcome(next.record),
      nodeId: to,
    }
    const newlyEliminated = ([0, 1, 2, 3] as const).filter(
      (seat) => next.eliminated[seat] && !game.eliminated[seat],
    )
    // 夺旗淘汰已有军旗音；这里只补“无棋可走”导致的淘汰提示音
    const flagOwner = flagOwnerOfRecord(next.record)
    const noMoveEliminated = newlyEliminated.filter((seat) => seat !== flagOwner)
    const eliminationSound = noMoveEliminated.length > 0
    const extraLogs = newlyEliminated.map((seat) => `${seatName(profiles, seat)} 出局`)
    const baseLogs = [...systemLogs, ...extraLogs]
    // 出局信息同时归档到当前复盘步，复盘战报才能按步显示
    const nextReplayEvents = newlyEliminated.length
      ? appendReplayEvents(
          replayEvents,
          nextTimeline.length - 1,
          extraLogs,
          profiles,
          extraLogs.map((_, index) => ({ kind: 'eliminate' as const, seat: newlyEliminated[index] })),
        )
      : replayEvents

    if (next.winner !== null) {
      const { scores, note } = computeScores(next.winner, next.moveCount)
      const nextProfiles = profiles.map((profile) => {
        const isWinnerTeam =
          next.winner !== 'draw' && teamOf(profile.seat) === next.winner
        return {
          ...profile,
          score: profile.score + scores[profile.seat],
          games: profile.games + 1,
          wins: profile.wins + (isWinnerTeam ? 1 : 0),
        }
      })
      const profilesSaved = saveProfiles(nextProfiles)
      if (!profilesSaved) notifyStorageFailureLater('本机存储空间不足，战绩未保存')
      const progressResult = finishedProgress(
        state.progress,
        progressViewerSeat(state),
        next.winner,
        nextTimeline,
        next.teams,
      )
      set({
        game: next,
        timeline: nextTimeline,
        moveSeq: state.moveSeq + 1,
        profiles: profilesSaved ? nextProfiles : profiles,
        progress: progressResult.saved ? progressResult.progress : state.progress,
        stage: 'end',
        selected: null,
        legalTargets: [],
        effect,
        handoff: null,
        modal: 'result',
        lastScores: profilesSaved ? scores : null,
        lastScoreNote: profilesSaved ? note : null,
        aiRetryCount: 0,
        systemLogs: [...baseLogs, `${winnerLabel(next.winner, nextProfiles)}。${note}`],
        replayEvents: nextReplayEvents,
        drawRequester: null,
        drawDeadline: null,
        localModalPausedAt: null,
      })
      if (progressResult.saved && progressResult.newlyUnlocked.length > 0) {
        state.showToast(unlockToastMessage(progressResult.newlyUnlocked))
      }
      playOutcomeSound(next, settings)
      if (eliminationSound) {
        window.setTimeout(
          () => playSound('dead', settings),
          eliminationSoundDelay(next),
        )
      }
      window.setTimeout(
        () => playSound(next.winner === 'draw' ? 'lose' : 'win', settings),
        eliminationSound ? eliminationSoundDelay(next) + 560 : 360,
      )
    } else {
      set({
        game: next,
        timeline: nextTimeline,
        moveSeq: state.moveSeq + 1,
        selected: null,
        legalTargets: [],
        effect,
        handoff: playHandoffFor(settings, next.turn),
        turnStartedAt: Date.now(),
        aiRetryCount: 0,
        systemLogs: baseLogs,
        replayEvents: nextReplayEvents,
      })
      playOutcomeSound(next, settings)
      if (eliminationSound) {
        window.setTimeout(
          () => playSound('dead', settings),
          eliminationSoundDelay(next),
        )
      }
    }

    if (effectTimer) window.clearTimeout(effectTimer)
    effectTimer = window.setTimeout(() => {
      if (get().effect?.id === effect.id) set({ effect: null })
    }, 900)
  },

  runAiTurn: () => {
    const state = get()
    const { stage, game, replayIndex, handoff, settings, paused, modal } = state
    if (stage !== 'play' || !game || replayIndex !== null || handoff || paused || modal !== 'none') return
    if (settings.mode !== 'ai' || game.turn === HUMAN_SEAT || game.winner !== null) return

    const gameAtTurn = game
    const seat = game.turn
    const moveCount = game.moveCount
    const turnKey = `${seat}:${moveCount}`
    if (aiTurnInFlight && aiTurnInFlight.game === gameAtTurn && aiTurnInFlight.key === turnKey) {
      return
    }
    const request = { game: gameAtTurn, key: turnKey }
    aiTurnInFlight = request
    // 成功与失败回调共用同一冻结守卫：暂停、弹窗、交接、复盘或局面已变化时忽略旧结果
    const isAiTurnStale = (): boolean => {
      const current = get()
      const currentGame = current.game
      return (
        current.stage !== 'play' ||
        current.settings.mode !== 'ai' ||
        current.replayIndex !== null ||
        current.handoff !== null ||
        current.paused ||
        current.modal !== 'none' ||
        currentGame !== gameAtTurn ||
        currentGame.turn !== seat ||
        currentGame.moveCount !== moveCount ||
        currentGame.winner !== null
      )
    }
    void chooseAiMoveAsync(gameAtTurn, seat, settings.visibility, {
      difficulty: settings.aiDifficulty,
      history: state.timeline,
      timeBudgetMs: settings.aiTimeBudgetMs,
      layoutPrior: 'ai',
      layoutPriorSeats: AI_LAYOUT_SEATS,
    })
      .then((move) => {
        if (!move) return
        if (isAiTurnStale()) return
        const targets = getLegalMoves(gameAtTurn, move.from).map((item) => item.to)
        set({ selected: move.from, legalTargets: targets })
        get().performMove(move.to)
      })
      .catch(() => {
        // Worker 与同步降级都失败：冻结期间直接忽略，恢复后由 AiController 重新调度
        if (isAiTurnStale()) return
        const current = get()
        const nextRetryCount = Math.min(current.aiRetryCount + 1, AI_MAX_RETRIES)
        set({ aiRetryCount: nextRetryCount })
        get().showToast(
          nextRetryCount >= AI_MAX_RETRIES
            ? 'AI 行动失败，请刷新页面或重开对局'
            : 'AI 行动失败，正在重试',
        )
      })
      .finally(() => {
        if (aiTurnInFlight === request) aiTurnInFlight = null
      })
  },

  dismissHandoff: () => {
    const { handoff, settings, perspective } = get()
    if (!handoff) return
    const now = Date.now()
    const resumeElapsed =
      typeof handoff.resumeElapsedMs === 'number' && Number.isFinite(handoff.resumeElapsedMs)
        ? Math.max(0, Math.min(LOCAL_TURN_MS, handoff.resumeElapsedMs))
        : null
    set({
      handoff: null,
      turnStartedAt: resumeElapsed === null ? now : now - resumeElapsed,
      perspective: settings.autoRotate ? handoff.seat : perspective,
      effect: null,
      selected: null,
      legalTargets: [],
    })
  },

  passTurn: (reason) => {
    const state = get()
    if (state.settings.mode === 'online') {
      // 联机倒计时由服务端执行，客户端不重复触发超时
      if (reason === 'timeout') return
      // 求和弹窗等弹窗期间不允许跳过，与服务端求和挂起拒绝口径一致
      if (state.modal !== 'none') return
      if (
        state.roomStatus !== 'play' ||
        !state.game ||
        state.mySeat === null ||
        state.game.turn !== state.mySeat ||
        state.game.winner !== null
      ) {
        return
      }
      sendNet({ type: 'pass' })
      return
    }
    if (state.paused) return
    const {
      stage,
      game,
      replayIndex,
      handoff,
      modal,
      settings,
      profiles,
      timeline,
      systemLogs,
      replayEvents,
      strikes,
    } = state
    if (
      stage !== 'play' ||
      !game ||
      replayIndex !== null ||
      handoff ||
      modal !== 'none' ||
      game.winner !== null
    ) {
      return
    }
    if (settings.mode === 'ai' && game.turn !== HUMAN_SEAT) return

    const seat = game.turn
    const count = (strikes[seat] ?? 0) + 1
    const nextStrikes = { ...strikes, [seat]: count }
    const name = seatName(profiles, seat)
    const reasonLabel = reason === 'timeout' ? '超时' : '跳过'
    const othersEliminatedSince = (next: GameState) =>
      ([0, 1, 2, 3] as const)
        .filter((item) => item !== seat && next.eliminated[item] && !game.eliminated[item])
        .map((item) => ({ seat: item, text: `${seatName(profiles, item)} 出局` }))
    const eventKind: ReplayEventKind = reason === 'timeout' ? 'timeout' : 'skip'
    // 跳过与超时共用次数，累计达到 5 次判负
    if (count >= 5) {
      const next = eliminateSeat(game, seat)
      const nextTimeline = [...timeline, cloneGame(next)]
      const eliminated = othersEliminatedSince(next)
      const eventLines = [`${name} ${reasonLabel}累计达到 5 次，判负`, ...eliminated.map((item) => item.text)]
      const eventMeta = replayEventMetaFor(eventLines, { seat, kind: eventKind }, eliminated.map((item) => item.seat))
      const logs = [...systemLogs, ...eventLines]
      if (next.winner !== null) {
        const finished = finishedState(
          next,
          profiles,
          logs,
          nextTimeline,
          state.progress,
          progressViewerSeat(state),
        )
        set({
          ...finished.patch,
          strikes: nextStrikes,
          aiRetryCount: 0,
          replayEvents: appendReplayEvents(
            replayEvents,
            nextTimeline.length - 1,
            eventLines,
            profiles,
            eventMeta,
          ),
        })
        if (finished.newlyUnlocked.length > 0) {
          get().showToast(unlockToastMessage(finished.newlyUnlocked))
        }
        playSound('dead', settings)
        return
      }
      set({
        game: next,
        timeline: nextTimeline,
        strikes: nextStrikes,
        handoff: playHandoffFor(settings, next.turn),
        turnStartedAt: Date.now(),
        aiRetryCount: 0,
        selected: null,
        legalTargets: [],
        effect: null,
        systemLogs: logs,
        replayEvents: appendReplayEvents(
          replayEvents,
          nextTimeline.length - 1,
          eventLines,
          profiles,
          eventMeta,
        ),
      })
      get().showToast(`${name} 跳过/超时累计 5 次，判负`)
      playSound('dead', settings)
      return
    }

    const next = advanceTurnFrom(game, seat)
    const eliminated = othersEliminatedSince(next)
    // 跳过/超时同样是一次操作，必须追加独立步骤，
    // 与联机服务端按操作生成的回放时间线保持一致，避免多次跳过挤在同一步
    const nextTimeline = [...timeline, cloneGame(next)]
    const eventLines = [
      `${name} ${reason === 'timeout' ? '超时未行动' : '选择跳过'}（${count}/5）`,
      ...eliminated.map((item) => item.text),
    ]
    const eventMeta = replayEventMetaFor(eventLines, { seat, kind: eventKind }, eliminated.map((item) => item.seat))
    const logs = [...systemLogs, ...eventLines]
    if (next.winner !== null) {
      const finished = finishedState(
        next,
        profiles,
        logs,
        nextTimeline,
        state.progress,
        progressViewerSeat(state),
      )
      set({
        ...finished.patch,
        strikes: nextStrikes,
        aiRetryCount: 0,
        replayEvents: appendReplayEvents(
          replayEvents,
          nextTimeline.length - 1,
          eventLines,
          profiles,
          eventMeta,
        ),
      })
      if (finished.newlyUnlocked.length > 0) {
        get().showToast(unlockToastMessage(finished.newlyUnlocked))
      }
      playSound('dead', settings)
      return
    }
    set({
      game: next,
      timeline: nextTimeline,
      strikes: nextStrikes,
      handoff: playHandoffFor(settings, next.turn),
      turnStartedAt: Date.now(),
      aiRetryCount: 0,
      selected: null,
      legalTargets: [],
      effect: null,
      systemLogs: logs,
      replayEvents: appendReplayEvents(
        replayEvents,
        nextTimeline.length - 1,
        eventLines,
        profiles,
        eventMeta,
      ),
    })
    get().showToast(reason === 'timeout' ? '思考超时，本回合已跳过' : '已跳过本回合')
    // 跳过 / 超时后若下一家已无棋可走，同样播放淘汰提示音
    if (eliminated.length > 0) playSound('dead', settings)
  },

  requestDraw: () => {
    const state = get()
    if (state.settings.mode === 'online') {
      if (
        state.roomStatus !== 'play' ||
        !state.game ||
        state.mySeat === null ||
        state.game.eliminated[state.mySeat] ||
        state.game.winner !== null ||
        state.drawRequester !== null
      ) {
        return
      }
      sendNet({ type: 'draw' })
      return
    }
    if (state.paused) return
    const {
      stage,
      game,
      replayIndex,
      handoff,
      modal,
      settings,
      profiles,
      timeline,
      systemLogs,
      replayEvents,
    } = state
    if (
      stage !== 'play' ||
      !game ||
      replayIndex !== null ||
      handoff ||
      modal !== 'none' ||
      game.winner !== null
    ) {
      return
    }
    if (settings.mode === 'ai' && game.turn !== HUMAN_SEAT) return

    const seat = game.turn
    const name = seatName(profiles, seat)
    // 单机模式其余三家都是电脑，默认同意求和
    if (settings.mode === 'ai') {
      const next = cloneGame(game)
      next.winner = 'draw'
      const nextTimeline = [...timeline, cloneGame(next)]
      const eventLines = [`${name} 请求求和，其他三家电脑均同意`]
      const logs = [...systemLogs, ...eventLines]
      const finished = finishedState(
        next,
        profiles,
        logs,
        nextTimeline,
        state.progress,
        progressViewerSeat(state),
      )
      set({
        ...finished.patch,
        replayEvents: appendReplayEvents(
          replayEvents,
          nextTimeline.length - 1,
          eventLines,
          profiles,
          [{ seat, kind: 'draw' }],
        ),
      })
      const baseMessage = '其他三家已同意，本局和棋'
      get().showToast(
        finished.newlyUnlocked.length > 0
          ? `${baseMessage} · ${unlockToastMessage(finished.newlyUnlocked)}`
          : baseMessage,
      )
      playSound('lose', settings)
      return
    }

    set({
      modal: 'draw',
      localModalPausedAt: localClockRunning(state) ? Date.now() : null,
      drawRequester: seat,
      drawDeadline: null,
      systemLogs: [...systemLogs, `${name} 请求求和`],
      replayEvents: appendReplayEvents(replayEvents, timeline.length - 1, [
        `${name} 请求求和`,
      ], profiles, [{ seat, kind: 'draw' }]),
    })
    playSound('select', settings)
  },

  acceptDraw: () => {
    const state = get()
    if (state.drawRequester === null || !state.game || state.game.winner !== null) return
    const next = cloneGame(state.game)
    next.winner = 'draw'
    const nextTimeline = [...state.timeline, cloneGame(next)]
    const eventLines = ['其他玩家均同意求和，本局和棋']
    const logs = [...state.systemLogs, ...eventLines]
    const finished = finishedState(
      next,
      state.profiles,
      logs,
      nextTimeline,
      state.progress,
      progressViewerSeat(state),
    )
    set({
      ...finished.patch,
      replayEvents: appendReplayEvents(
        state.replayEvents,
        nextTimeline.length - 1,
        eventLines,
        state.profiles,
        [{ seat: null, kind: 'draw' }],
      ),
    })
    if (finished.newlyUnlocked.length > 0) {
      state.showToast(unlockToastMessage(finished.newlyUnlocked))
    }
    playSound('lose', state.settings)
  },

  declineDraw: (reason) => {
    const state = get()
    if (state.drawRequester === null) return
    const timeout = reason === 'timeout'
    const text = timeout ? '求和请求超时，已取消' : '求和请求被拒绝'
    set({
      modal: 'none',
      ...localClockResumePatch(state),
      drawRequester: null,
      drawDeadline: null,
      systemLogs: [...state.systemLogs, text],
      replayEvents: appendReplayEvents(state.replayEvents, state.timeline.length - 1, [
        text,
      ], state.profiles, [{ seat: null, kind: 'draw' }]),
    })
    get().showToast(timeout ? '求和请求超时，已取消' : '求和请求被拒绝')
    playSound('select', state.settings)
  },

  surrender: () => {
    const state = get()
    // 20 步之内不允许投降（联机模式服务端也会校验）
    if (
      state.stage === 'play' &&
      state.game &&
      state.game.winner === null &&
      state.game.moveCount < 20
    ) {
      state.showToast('20 步之内不允许投降')
      return false
    }
    if (state.settings.mode === 'online') {
      // 求和弹窗等弹窗期间不允许投降，与服务端求和挂起拒绝口径一致
      if (state.modal !== 'none') return false
      if (
        state.roomStatus !== 'play' ||
        !state.game ||
        state.mySeat === null ||
        state.game.turn !== state.mySeat ||
        state.game.winner !== null
      ) {
        return false
      }
      sendNet({ type: 'surrender' })
      return true
    }
    if (state.paused) return false
    const {
      stage,
      game,
      replayIndex,
      handoff,
      modal,
      settings,
      profiles,
      timeline,
      systemLogs,
      replayEvents,
    } = state
    if (
      stage !== 'play' ||
      !game ||
      replayIndex !== null ||
      handoff ||
      modal !== 'none' ||
      game.winner !== null
    ) {
      return false
    }
    if (settings.mode === 'ai' && game.turn !== HUMAN_SEAT) return false

    const seat = game.turn
    const name = seatName(profiles, seat)
    const next = eliminateSeat(game, seat)
    const nextTimeline = [...timeline, cloneGame(next)]
    const eliminatedSeats = ([0, 1, 2, 3] as const)
      .filter((item) => item !== seat && next.eliminated[item] && !game.eliminated[item])
    const extraLogs = eliminatedSeats.map((item) => `${seatName(profiles, item)} 出局`)
    const eventLines = [`${name} 投降，退出本局`, ...extraLogs]
    const eventMeta = replayEventMetaFor(eventLines, { seat, kind: 'surrender' }, [...eliminatedSeats])
    const logs = [...systemLogs, ...eventLines]

    if (next.winner !== null) {
      const finished = finishedState(
        next,
        profiles,
        logs,
        nextTimeline,
        state.progress,
        progressViewerSeat(state),
      )
      set({
        ...finished.patch,
        replayEvents: appendReplayEvents(
          replayEvents,
          nextTimeline.length - 1,
          eventLines,
          profiles,
          eventMeta,
        ),
      })
      if (finished.newlyUnlocked.length > 0) {
        get().showToast(unlockToastMessage(finished.newlyUnlocked))
      }
      playSound('dead', settings)
      return true
    }

    set({
      game: next,
      timeline: nextTimeline,
      handoff: playHandoffFor(settings, next.turn),
      turnStartedAt: Date.now(),
      selected: null,
      legalTargets: [],
      effect: null,
      systemLogs: logs,
      replayEvents: appendReplayEvents(
        replayEvents,
        nextTimeline.length - 1,
        eventLines,
        profiles,
        eventMeta,
      ),
    })
    get().showToast(`${name} 已投降`)
    playSound('dead', settings)
    return true
  },

  setPieceMark: (pieceId, mark) => {
    const state = get()
    if (state.paused && state.settings.mode !== 'online') return
    if (state.modal !== 'none') return
    const { marks } = state
    if (mark === null) {
      if (!(pieceId in marks)) return
      const next = { ...marks }
      delete next[pieceId]
      set({ marks: next })
    } else {
      set({ marks: { ...marks, [pieceId]: mark } })
    }
  },

  setPerspective: (seat) => set({ perspective: seat }),

  startReplay: () => {
    const { stage, timeline, replayOrigin } = get()
    if (stage !== 'end') {
      get().showToast('对局结束后才能查看复盘')
      return
    }
    if (timeline.length <= 1) {
      get().showToast('暂无可复盘的走子记录')
      return
    }
    set({
      replayIndex: 0,
      replayForward: false,
      replayOrigin: replayOrigin ?? 'live',
      replaySpeed: DEFAULT_REPLAY_SPEED,
      autoPlay: false,
      selected: null,
      legalTargets: [],
      handoff: null,
      pendingPlayHandoff: false,
      modal: 'none',
      effect: null,
    })
    if (get().settings.mode === 'online' && get().mySeat !== null) {
      sendNet({ type: 'replay-status', active: true })
    }
  },

  setReplayIndex: (index, options) => {
    const { stage, timeline, replayIndex, settings, modal } = get()
    if (stage !== 'end' || modal !== 'none') return
    const clamped = Math.max(0, Math.min(index, timeline.length - 1))
    const forward = replayIndex === null || clamped > replayIndex
    if (clamped !== replayIndex) {
      // 复盘步进时只有进入新的走子才播放对应音效；跳过/超时快照会沿用上一条战报，
      // 不能重复播放上一次行动的声音。后退则播放轻提示音。
      if (forward) {
        const snapshot = timeline[clamped]
        const previousSnapshot = replayIndex !== null ? timeline[replayIndex] : null
        const previousRecordIndex =
          replayIndex !== null ? (timeline[replayIndex]?.record?.index ?? 0) : 0
        const nextRecordIndex = snapshot?.record?.index ?? 0
        const recordChanged =
          Boolean(snapshot) && nextRecordIndex > 0 && nextRecordIndex !== previousRecordIndex
        if (recordChanged && snapshot) {
          playOutcomeSound(snapshot, settings)
        }
        // 复盘同样要补“无棋可走”淘汰音：夺旗淘汰已有军旗音，不重复播放
        const flagOwner = flagOwnerOfRecord(snapshot?.record ?? null)
        const newlyEliminated =
          snapshot && previousSnapshot
            ? ([0, 1, 2, 3] as const).filter(
                (seat) => snapshot.eliminated[seat] && !previousSnapshot.eliminated[seat],
              )
            : []
        if (newlyEliminated.some((seat) => seat !== flagOwner) && snapshot) {
          window.setTimeout(
            () => playSound('dead', settings),
            recordChanged ? eliminationSoundDelay(snapshot) : 0,
          )
        }
      } else {
        playSound('select', settings)
      }
    }
    set({
      replayIndex: clamped,
      replayForward: forward,
      selected: null,
      legalTargets: [],
      effect: null,
      // 手动步进、滑杆、关键事件与战报定位都暂停自动播放；自动播放定时器显式传入 keepAutoPlay
      ...(options?.keepAutoPlay ? {} : { autoPlay: false }),
    })
  },

  exitReplay: () => {
    const { replayOrigin, settings, mySeat } = get()
    if (settings.mode === 'online' && mySeat !== null) {
      sendNet({ type: 'replay-status', active: false })
    }
    if (replayOrigin === 'import' || replayOrigin === 'archive') {
      const { layouts } = get()
      set({
        stage: 'setup',
        layouts,
        confirmed: setupConfirmedFor(settings),
        setupSeat: HUMAN_SEAT,
        setupSelected: null,
        setupErrors: [],
        ...setupSessionFor(HUMAN_SEAT, layouts[HUMAN_SEAT]),
        game: null,
        timeline: [],
        ...freshReplayPatch(),
        replayForward: false,
        selected: null,
        legalTargets: [],
        effect: null,
        modal: 'none',
        handoff: null,
        pendingPlayHandoff: false,
        lastDispatchSeat: null,
        drawRequester: null,
        drawDeadline: null,
        paused: false,
        pausedAt: null,
        localModalPausedAt: null,
      })
      return
    }
    set({
      replayIndex: null,
      replayForward: false,
      replayOrigin: null,
      replayPlayerNames: null,
      autoPlay: false,
      selected: null,
      legalTargets: [],
      effect: null,
      modal: 'none',
    })
  },

  setAutoPlay: (value) => {
    if (get().modal !== 'none') return
    set({ autoPlay: value })
  },

  setReplaySpeed: (speed) => {
    const next = normalizeReplaySpeed(speed)
    if (next === get().replaySpeed) return
    set({ replaySpeed: next })
  },

  toggleAutoPlay: () => {
    const { stage, autoPlay, replayIndex, timeline, modal } = get()
    if (modal !== 'none') return
    if (autoPlay) {
      set({ autoPlay: false })
      return
    }
    if (stage !== 'end') {
      get().showToast('对局结束后才能查看复盘')
      return
    }
    if (timeline.length <= 1) {
      get().showToast('暂无可复盘的走子记录')
      return
    }
    if (replayIndex === null) {
      set({
        replayIndex: 0,
        replayForward: false,
        replayOrigin: 'live',
        replaySpeed: DEFAULT_REPLAY_SPEED,
        autoPlay: true,
        selected: null,
        legalTargets: [],
        handoff: null,
        effect: null,
        modal: 'none',
      })
      return
    }
    // 已停在最后一步时再次播放，从第一步重新开始
    if (replayIndex >= timeline.length - 1) {
      set({
        replayIndex: 0,
        replayForward: false,
        autoPlay: true,
        selected: null,
        legalTargets: [],
        effect: null,
      })
      return
    }
    set({ autoPlay: true })
  },

  saveCurrentReplayToLibrary: () => {
    const state = get()
    if (state.stage !== 'end' || state.timeline.length <= 1) {
      state.showToast('暂无可收录的复盘')
      return
    }
    if (
      state.currentReplayId &&
      state.replayArchive.some((item) => item.id === state.currentReplayId)
    ) {
      state.showToast('本局已在最近对局中')
      return
    }
    const last = state.timeline[state.timeline.length - 1]
    // 以磁盘最新数据为基础合并，避免其他标签页的重命名 / 收藏 / 删除被陈旧内存覆盖
    const freshArchive = loadReplayArchive()
    const archived = state.currentReplayId
      ? freshArchive.find((item) => item.id === state.currentReplayId)
      : undefined
    const entry = createArchivedReplay(
      {
        name: state.importedReplayName ?? archived?.name,
        createdAt: Date.now(),
        mode: state.replayOrigin === 'import' ? 'import' : state.settings.mode,
        playerNames: replayDisplayNames(state),
        moveCount: state.game?.moveCount ?? last?.moveCount ?? 0,
        winner: state.game?.winner ?? last?.winner ?? null,
        favorite: archived?.favorite ?? state.importedReplayFavorite,
        rulesVersion: RULES_VERSION,
        timeline: state.timeline,
        events: state.replayEvents,
        comments: state.comments,
        perspective: state.perspective,
        // 仅实时对局携带实例标识；导入 / 归档复盘再次收录不参与实例去重
        instanceId: state.replayOrigin === 'live' ? state.gameInstanceId ?? undefined : undefined,
      },
      freshArchive,
    )
    let next: ArchivedReplay[]
    try {
      next = pruneArchiveByBudget(addArchivedReplay(freshArchive, entry, REPLAY_ARCHIVE_LIMIT))
    } catch {
      state.showToast('复盘数据异常，未能收录本局复盘')
      return
    }
    if (!next.some((item) => item.id === entry.id)) {
      // 区分「已在库中」与「被预算淘汰」（data#8）：条目自身超预算时不再误报已在最近对局中
      state.showToast(
        estimateEntryBytes(entry) > ARCHIVE_BYTE_BUDGET
          ? '复盘体积超过归档预算，未能收录'
          : '归档空间不足，未能收录本局复盘',
      )
      return
    }
    if (!saveReplayArchive(next)) {
      state.showToast('本机存储空间不足，未能收录本局复盘')
      return
    }
    set({ replayArchive: next, currentReplayId: entry.id })
    state.showToast('已收录到最近对局')
  },

  renameReplayById: (id, name) => {
    const state = get()
    if (!name.trim()) return
    const freshArchive = loadReplayArchive()
    if (!freshArchive.some((item) => item.id === id)) return
    const next = renameArchivedReplay(freshArchive, id, name)
    if (!saveReplayArchive(next)) {
      state.showToast('本机存储空间不足，重命名未保存')
      return
    }
    set({ replayArchive: next })
  },

  toggleReplayFavorite: (id) => {
    const state = get()
    const freshArchive = loadReplayArchive()
    if (!freshArchive.some((item) => item.id === id)) return
    const next = toggleArchivedReplayFavorite(freshArchive, id)
    if (!saveReplayArchive(next)) {
      state.showToast('本机存储空间不足，收藏状态未保存')
      return
    }
    set({ replayArchive: next })
  },

  deleteReplay: (id) => {
    const state = get()
    const freshArchive = loadReplayArchive()
    if (!freshArchive.some((item) => item.id === id)) return
    const next = removeArchivedReplay(freshArchive, id)
    if (!saveReplayArchive(next)) {
      state.showToast('本机存储空间不足，删除未保存')
      return
    }
    set({
      replayArchive: next,
      ...(state.currentReplayId === id ? { currentReplayId: null, replayPlayerNames: null } : {}),
    })
    state.showToast('已删除该对局')
  },

  openArchivedReplay: (id) => {
    const state = get()
    const entry = state.replayArchive.find((item) => item.id === id)
    if (!entry) {
      state.showToast('未找到该对局')
      return
    }
    if (state.settings.mode === 'online') {
      state.showToast('联机模式下不能打开最近对局')
      return
    }
    if (state.stage === 'play') {
      state.showToast('对局进行中不能打开最近对局')
      return
    }
    if (entry.timeline.length === 0) {
      state.showToast('该对局缺少可复盘的记录')
      return
    }
    let timeline: GameState[]
    try {
      timeline = entry.timeline.map((snapshot) => cloneGame(snapshot))
    } catch {
      // 归档条目残留无法克隆的畸形数据（data#3）时给出明确提示，而不是让 RangeError 逃逸
      get().showToast('该对局数据异常，无法打开')
      return
    }
    const last = timeline[timeline.length - 1]
    syncReplayEventCounter(entry.events)
    set({
      stage: 'end',
      game: cloneGame(last),
      timeline,
      marks: {},
      replayIndex: 0,
      replayForward: false,
      replayOrigin: 'archive',
      replaySpeed: DEFAULT_REPLAY_SPEED,
      replayEvents: entry.events.map((event) => ({ ...event })),
      currentReplayId: entry.id,
      importedReplayName: null,
      importedReplayFavorite: false,
      replayPlayerNames: [...entry.playerNames],
      gameInstanceId: null,
      autoPlay: false,
      comments: { ...entry.comments },
      perspective: entry.perspective,
      selected: null,
      legalTargets: [],
      effect: null,
      handoff: null,
      modal: 'none',
      lastScores: null,
      lastScoreNote: null,
      drawRequester: null,
      drawDeadline: null,
      localModalPausedAt: null,
      systemLogs: [`正在查看最近对局：${entry.name}`],
    })
  },

  exportReplayById: (id) => {
    const state = get()
    const entry = state.replayArchive.find((item) => item.id === id)
    if (!entry) {
      state.showToast('未找到该对局')
      return
    }
    if (
      !downloadJson(`四国军棋-复盘-${entry.name}.json`, {
        version: 1,
        kind: 'replay',
        name: entry.name,
        favorite: entry.favorite,
        comments: normalizeReplayComments(entry.comments),
        perspective: entry.perspective,
        players: entry.playerNames,
        timeline: entry.timeline,
        events: entry.events,
      })
    ) {
      get().showToast('复盘数据异常，导出失败')
      return
    }
    state.showToast('复盘已导出')
  },

  setSettings: (patch) => {
    const current = get()
    const next = normalizeSettings({
      ...current.settings,
      ...patch,
      volumes: { ...current.settings.volumes, ...(patch.volumes ?? {}) },
    })
    const { game, stage, handoff, perspective } = current
    const modeChanged = next.mode !== current.settings.mode

    // 进入联机大厅不等于已进入联机房间：保留当前本地模式与对局，等真正创建 / 加入 / 旁观房间时再切到 online
    if (modeChanged && next.mode === 'online' && current.settings.mode !== 'online') {
      const preserved = normalizeSettings({ ...next, mode: current.settings.mode })
      if (
        JSON.stringify(preserved) !== JSON.stringify(current.settings) &&
        !saveSettings(preserved)
      ) {
        get().showToast('本机存储空间不足，设置未保存')
        return
      }
      const freezeAt =
        current.modal === 'none' && localClockRunning(current)
          ? Date.now()
          : current.localModalPausedAt
      set({
        settings: preserved,
        modal: 'online',
        onlineError: null,
        localModalPausedAt: freezeAt,
        onlineReturnMode: current.settings.mode === 'ai' ? 'ai' : 'hotseat',
      })
      return
    }
    if (!saveSettings(next)) {
      get().showToast('本机存储空间不足，设置未保存')
      return
    }

    // 离开联机模式时断开房间，并回到本地布阵
    if (modeChanged && current.settings.mode === 'online' && next.mode !== 'online') {
      leaveNetRoom()
      const layouts = createAiGameLayouts()
      set({
        settings: next,
        stage: 'setup',
        layouts,
        marks: {},
        // 退出联机时恢复本地昵称，避免热座 / 单机继续显示房间里的联机昵称
        profiles: loadProfiles(),
        confirmed: setupConfirmedFor(next),
        setupSeat: HUMAN_SEAT,
        setupSelected: null,
        setupErrors: [],
        ...setupSessionFor(HUMAN_SEAT, layouts[HUMAN_SEAT]),
        lastDispatchSeat: null,
        game: null,
        timeline: [],
        replayIndex: null,
        replayOrigin: null,
        replaySpeed: DEFAULT_REPLAY_SPEED,
        replayEvents: [],
        currentReplayId: null,
        importedReplayName: null,
        importedReplayFavorite: false,
        replayPlayerNames: null,
        gameInstanceId: null,
        comments: {},
        selected: null,
        legalTargets: [],
        perspective: HUMAN_SEAT,
        handoff: null,
        strikes: emptyStrikes(),
        turnStartedAt: Date.now(),
        drawRequester: null,
        drawDeadline: null,
        modal: 'none',
        localModalPausedAt: null,
        effect: null,
        autoPlay: false,
        lastScores: null,
        lastScoreNote: null,
        onlineConn: 'idle',
        onlineError: null,
        onlineSessionEpoch: null,
        onlineRoomClosed: true,
        roomId: null,
        roomStatus: null,
        roomSeats: emptyRoomSeats(),
        roomParticipants: emptyRoomParticipants(),
        mySeat: null,
        hostSeat: null,
        turnDeadline: null,
        onlineVotes: emptyVotes(),
        roomDuel: false,
        swapRequest: null,
        restartVotes: emptyReady(),
        takeover: emptyReady(),
        roomSpectators: [],
        chatMessages: [],
        spectating: false,
        systemLogs: [...current.systemLogs, '已退出联机房间'],
      })
      return
    }

    const visibilityChanged = next.visibility !== current.settings.visibility
    // 设置弹窗内首次变更时补记会话快照（openModal 已记录时沿用），供关闭时判断取消路径
    const settingsSnapshot =
      current.modal === 'settings' && current.settingsModalSnapshot === null
        ? {
            paused: current.paused,
            pausedAt: current.pausedAt,
            turnStartedAt: current.turnStartedAt,
            localModalPausedAt: current.localModalPausedAt,
            visibility: current.settings.visibility,
            mode: current.settings.mode,
          }
        : current.settingsModalSnapshot
    // 暂停中切换明暗度或本地模式时解除暂停：保留已消耗时间并从当前剩余秒数继续，
    // 若此时仍在设置弹窗内，则沿用弹窗冻结机制等关闭后再开始计时
    let pauseResumePatch: Partial<
      Pick<JunqiStore, 'paused' | 'pausedAt' | 'turnStartedAt' | 'localModalPausedAt'>
    > = {}
    if ((modeChanged || visibilityChanged) && current.paused && stage === 'play' && !handoff) {
      const now = Date.now()
      const pausedAt = current.pausedAt ?? now
      const elapsed = Math.max(0, Math.min(LOCAL_TURN_MS, pausedAt - current.turnStartedAt))
      pauseResumePatch = {
        paused: false,
        pausedAt: null,
        turnStartedAt: now - elapsed,
        localModalPausedAt: current.modal !== 'none' ? now : null,
      }
    }

    const wantsPlayHandoff =
      (visibilityChanged || modeChanged) &&
      next.mode !== 'ai' &&
      next.mode !== 'online' &&
      next.visibility !== 'open' &&
      stage === 'play' &&
      game !== null &&
      game.winner === null &&
      !handoff
    // 设置弹窗打开期间不立即创建交接幕布，记录待交接标记，等关闭弹窗后再创建，
    // 保证任意时刻弹窗与交接幕布不同时存在；切回全明或离开热座则清除待交接
    let nextPendingPlayHandoff = current.pendingPlayHandoff
    if (next.mode === 'ai' || next.mode === 'online' || next.visibility === 'open') {
      nextPendingPlayHandoff = false
    } else if (wantsPlayHandoff) {
      nextPendingPlayHandoff = current.modal !== 'none'
    }
    const creatingPlayHandoff = wantsPlayHandoff && current.modal === 'none'
    let nextHandoff: HandoffState | null
    if (creatingPlayHandoff && game) {
      // 设置中切换明暗度生成的交接仍属于同一回合：记录进入交接前的已消耗时间，
      // 关闭交接幕布后从剩余时间继续；全明→暗棋→全明多次切换也沿用同一口径
      const now = Date.now()
      const effectiveStartedAt = pauseResumePatch.turnStartedAt ?? current.turnStartedAt
      const effectiveFreezeAt = pauseResumePatch.localModalPausedAt ?? current.localModalPausedAt
      const elapsed = Math.max(
        0,
        Math.min(LOCAL_TURN_MS, (effectiveFreezeAt ?? now) - effectiveStartedAt),
      )
      nextHandoff = { seat: game.turn, kind: 'play', resumeElapsedMs: elapsed }
    } else if (
      next.mode === 'ai' ||
      next.mode === 'online' ||
      next.visibility === 'open'
    ) {
      nextHandoff = null
    } else {
      nextHandoff = handoff
    }

    let nextPerspective = perspective
    if (modeChanged && next.mode === 'ai') nextPerspective = HUMAN_SEAT
    else if (modeChanged && stage === 'setup') nextPerspective = HUMAN_SEAT
    else if (
      next.autoRotate &&
      stage === 'play' &&
      game &&
      next.visibility !== 'open' &&
      next.mode !== 'ai' &&
      next.mode !== 'online'
    ) {
      nextPerspective = game.turn
    }

    // 切换对战模式时重置布阵进度：单机模式由电脑接管其余三家
    const nextSetupLayouts =
      modeChanged && stage === 'setup' && next.mode === 'ai'
        ? replaceAiSeats(current.layouts)
        : current.layouts
    const setupPatch =
      modeChanged && stage === 'setup'
        ? {
            confirmed: setupConfirmedFor(next),
            setupSeat: HUMAN_SEAT,
            setupSelected: null,
            setupErrors: [] as SetupValidationError[],
            ...setupSessionFor(HUMAN_SEAT, nextSetupLayouts[HUMAN_SEAT]),
            ...(next.mode === 'ai' ? { layouts: nextSetupLayouts } : {}),
          }
        : {}

    set({
      settings: next,
      handoff: nextHandoff,
      pendingPlayHandoff: nextPendingPlayHandoff,
      settingsModalSnapshot: settingsSnapshot,
      perspective: nextPerspective,
      ...setupPatch,
      ...pauseResumePatch,
      ...(modeChanged ? { selected: null, legalTargets: [] } : {}),
    })
  },

  updateName: (seat, name) => {
    const trimmed = truncateGrapheme(name.trim(), MAX_PLAYER_NAME_LENGTH)
    if (!trimmed) return
    const profiles = get().profiles.map((profile) =>
      profile.seat === seat ? { ...profile, name: trimmed } : profile,
    )
    if (!saveProfiles(profiles)) {
      get().showToast('本机存储空间不足，昵称未保存')
      return
    }
    set({ profiles })
  },

  resetStats: () => {
    const freshProfiles = loadProfiles().map((profile) => ({
      ...profile,
      score: 0,
      games: 0,
      wins: 0,
    }))
    if (!saveProfiles(freshProfiles)) {
      get().showToast('本机存储空间不足，战绩未重置')
      return
    }
    set({ profiles: freshProfiles })
    get().showToast('战绩已重置')
  },

  equipUnlock: (seat, slot, id) => {
    const state = get()
    const next = equipProgressItem(state.progress, seat, slot, id)
    if (next === state.progress) return
    if (!saveProgress(next)) {
      get().showToast('本机存储空间不足，收藏未保存')
      return
    }
    set({ progress: next })
  },

  resetCollection: () => {
    const fresh = resetStoredProgress()
    if (!saveProgress(fresh)) {
      get().showToast('本机存储空间不足，收藏进度未重置')
      return
    }
    set({ progress: fresh })
    get().showToast('本地收藏已重置')
  },

  openModal: (modal) => {
    if (modal === 'none') {
      get().closeModal()
      return
    }
    const state = get()
    const freezeAt =
      state.modal === 'none' && localClockRunning(state) ? Date.now() : state.localModalPausedAt
    const settingsModalSnapshot =
      modal === 'settings'
        ? state.modal === 'settings'
          ? state.settingsModalSnapshot
          : {
              paused: state.paused,
              pausedAt: state.pausedAt,
              turnStartedAt: state.turnStartedAt,
              localModalPausedAt: state.localModalPausedAt,
              visibility: state.settings.visibility,
              mode: state.settings.mode,
            }
        : null
    set({
      modal,
      localModalPausedAt: freezeAt,
      settingsModalSnapshot,
      ...(state.modal === 'none' ? { pendingPlayHandoff: false } : {}),
    })
  },
  closeModal: () => {
    const state = get()
    const snapshot = state.modal === 'settings' ? state.settingsModalSnapshot : null
    // 最终明暗度与本地模式都回到打开设置前：视为取消路径，不生成交接也不解除暂停
    const revertedSettings =
      snapshot !== null &&
      state.settings.visibility === snapshot.visibility &&
      state.settings.mode === snapshot.mode
    const restorePaused: Partial<
      Pick<JunqiStore, 'paused' | 'pausedAt' | 'turnStartedAt' | 'localModalPausedAt'>
    > =
      revertedSettings && snapshot !== null && snapshot.paused
        ? {
            paused: true,
            pausedAt: snapshot.pausedAt,
            turnStartedAt: snapshot.turnStartedAt,
            localModalPausedAt: snapshot.localModalPausedAt,
          }
        : {}
    // 求和请求挂起时被其他弹窗覆盖：关闭覆盖弹窗后回到求和弹窗，
    // 保持本地时钟冻结与棋盘锁定，避免 drawRequester 残留却失去投票 / 结算入口
    const drawPending = state.drawRequester !== null && state.modal !== 'draw'
    let nextHandoff = state.handoff
    if (!drawPending && state.pendingPlayHandoff && !revertedSettings) {
      const { settings, stage, game, handoff, turnStartedAt, localModalPausedAt } = state
      if (
        settings.mode !== 'ai' &&
        settings.mode !== 'online' &&
        settings.visibility !== 'open' &&
        stage === 'play' &&
        game !== null &&
        game.winner === null &&
        !handoff
      ) {
        // 弹窗期间时钟按 localModalPausedAt 冻结，交接沿用弹窗冻结口径，
        // 不把弹窗停留时间计入已消耗回合时间
        const now = Date.now()
        const elapsed = Math.max(
          0,
          Math.min(LOCAL_TURN_MS, (localModalPausedAt ?? now) - turnStartedAt),
        )
        nextHandoff = { seat: game.turn, kind: 'play', resumeElapsedMs: elapsed }
      }
    }
    const closingResume = state.modal === 'resume'
    set({
      // 跨标签冲突弹窗被联机 / 其他弹窗临时覆盖后，关闭覆盖弹窗时自动回到冲突选择；
      // 若直接关闭冲突弹窗本身则视为关闭该冲突状态，清空 resumeShared / resumeCandidate，避免后续弹窗关闭时粘滞复活
      modal: drawPending
        ? 'draw'
        : state.resumeShared && !closingResume
          ? 'resume'
          : 'none',
      ...(closingResume ? { resumeShared: null, resumeCandidate: null } : {}),
      ...(drawPending
        ? { localModalPausedAt: state.localModalPausedAt }
        : revertedSettings && snapshot?.paused
          ? restorePaused
          : localClockResumePatch(state)),
      handoff: nextHandoff,
      pendingPlayHandoff: drawPending ? state.pendingPlayHandoff : false,
      settingsModalSnapshot: null,
    })
  },

  showToast: (message) => {
    set({ toast: message })
    if (toastTimer) globalThis.clearTimeout(toastTimer)
    toastTimer = globalThis.setTimeout(() => set({ toast: null }), 2200)
  },

  saveLayoutToFile: (targetSeat) => {
    const state = get()
    const seat = targetSeat ?? (state.stage === 'setup' ? state.setupSeat : state.perspective)
    if (state.settings.mode === 'online' && seat !== state.mySeat) {
      get().showToast('联机模式下只能保存自己的阵型')
      return
    }
    const layout = currentLayoutForSeat(state, seat)
    if (Object.keys(layout).length === 0) {
      get().showToast('该家暂无可保存的布局')
      return
    }
    // 与 overwriteSavedLayout 一致（data#4）：写入 / 导出前先校验，非法布阵不再假成功
    const layoutErrors = validateLayout(seat, layout)
    if (layoutErrors.length) {
      get().showToast(layoutErrors[0].message)
      return
    }
    const cells = toRelativeLayout(seat, layout)
    const names = replayDisplayNames(state)
    const name = names[seat] ?? `玩家${seat + 1}`
    if (
      !downloadJson(`四国军棋-${name}-布阵.json`, {
        version: 1,
        kind: 'layout',
        name,
        seat,
        cells,
      })
    ) {
      get().showToast('布阵导出失败，数据异常')
      return
    }
    const freshLayouts = loadSavedLayouts()
    const saved = createSavedLayoutEntry(
      freshLayouts,
      seat,
      `${name}的布阵`,
      cells,
      Date.now(),
    )
    const nextSaved = [saved, ...freshLayouts].slice(0, LAYOUT_LIBRARY_LIMIT)
    if (!saveSavedLayouts(nextSaved)) {
      get().showToast('本机存储空间不足，布局未能存入布局库')
      return
    }
    set({ savedLayouts: nextSaved })
    get().showToast('布局已导出并存入布局库')
  },

  saveLayoutToLibrary: (name) => {
    const state = get()
    const seat = state.stage === 'setup' ? state.setupSeat : state.perspective
    if (state.settings.mode === 'online' && (state.mySeat === null || seat !== state.mySeat)) {
      get().showToast('联机模式下只能保存自己的阵型')
      return
    }
    const layout = currentLayoutForSeat(state, seat)
    if (Object.keys(layout).length === 0) {
      get().showToast('该家暂无可保存的布局')
      return
    }
    // 与 overwriteSavedLayout 一致（data#4）：非法布阵不写入布局库，避免「保存成功」后刷新丢失
    const layoutErrors = validateLayout(seat, layout)
    if (layoutErrors.length) {
      get().showToast(layoutErrors[0].message)
      return
    }
    const cells = toRelativeLayout(seat, layout)
    const names = replayDisplayNames(state)
    const fallbackName = `${names[seat] ?? `玩家${seat + 1}`}的布阵`
    const freshLayouts = loadSavedLayouts()
    const saved = createSavedLayoutEntry(
      freshLayouts,
      seat,
      name.trim() || fallbackName,
      cells,
      Date.now(),
    )
    const nextSaved = [saved, ...freshLayouts].slice(0, LAYOUT_LIBRARY_LIMIT)
    if (!saveSavedLayouts(nextSaved)) {
      get().showToast('本机存储空间不足，布阵未能保存到布局库')
      return
    }
    set({ savedLayouts: nextSaved })
    get().showToast('布阵已保存到布局库')
  },

  applySavedLayout: (id) => {
    const state = get()
    if (state.stage !== 'setup') {
      get().showToast('请在布阵阶段应用布局')
      return
    }
    if (!isSetupEditable(state)) {
      if (state.settings.mode === 'online') get().showToast('阵型已提交，不能继续修改')
      else if (state.settings.mode !== 'ai' || state.setupSeat === HUMAN_SEAT) {
        get().showToast('当前阵型不可修改')
      }
      return
    }
    const saved = state.savedLayouts.find((item) => item.id === id)
    if (!saved) return
    const layout = fromRelativeLayout(state.setupSeat, saved.cells)
    const errors = validateLayout(state.setupSeat, layout)
    if (errors.length) {
      get().showToast(errors[0].message)
      return
    }
    const nextSaved = touchSavedLayoutUsage(loadSavedLayouts(), id, Date.now())
    if (!saveSavedLayouts(nextSaved)) {
      get().showToast('本机存储空间不足，布局使用记录未保存')
    }
    set({
      ...commitSetupLayout(state, layout),
      modal: 'none',
      savedLayouts: nextSaved,
    })
    get().showToast(`已应用「${saved.name}」`)
  },

  renameSavedLayout: (id, name) => {
    const state = get()
    const trimmed = name.trim()
    if (!trimmed) {
      get().showToast('布局名称不能为空')
      return
    }
    const freshLayouts = loadSavedLayouts()
    const nextSaved = renameSavedLayoutEntry(freshLayouts, id, trimmed)
    if (nextSaved === freshLayouts) return
    if (!saveSavedLayouts(nextSaved)) {
      state.showToast('本机存储空间不足，重命名未保存')
      return
    }
    set({ savedLayouts: nextSaved })
    get().showToast('布局已重命名')
  },

  overwriteSavedLayout: (id) => {
    const state = get()
    if (state.stage !== 'setup' || !isSetupEditable(state)) {
      get().showToast('请在可编辑的布阵阶段覆盖布局')
      return
    }
    const saved = state.savedLayouts.find((item) => item.id === id)
    if (!saved) return
    const layout = state.layouts[state.setupSeat]
    const errors = validateLayout(state.setupSeat, layout)
    if (errors.length) {
      get().showToast('当前阵型尚不合规，不能覆盖布局')
      return
    }
    const cells = toRelativeLayout(state.setupSeat, layout)
    const freshLayouts = loadSavedLayouts()
    const nextSaved = overwriteSavedLayoutEntry(
      freshLayouts,
      id,
      state.setupSeat,
      cells,
      Date.now(),
    )
    if (nextSaved === freshLayouts) return
    const bounded = nextSaved.slice(0, LAYOUT_LIBRARY_LIMIT)
    if (!saveSavedLayouts(bounded)) {
      get().showToast('本机存储空间不足，覆盖未保存')
      return
    }
    set({ savedLayouts: bounded })
    get().showToast(`已用当前阵型覆盖「${saved.name}」`)
  },

  deleteSavedLayout: (id) => {
    const nextSaved = loadSavedLayouts().filter((item) => item.id !== id)
    if (!saveSavedLayouts(nextSaved)) {
      get().showToast('本机存储空间不足，删除未保存')
      return
    }
    set({ savedLayouts: nextSaved })
  },

  importFile: async (file, mode = 'layout') => {
    try {
      if (file.size > MAX_IMPORT_FILE_BYTES) {
        get().showToast('复盘文件过大，未能导入')
        return
      }
      const data = (await readFileJson(file)) as Record<string, unknown>
      const kind = typeof data.kind === 'string' ? data.kind : null
      const hasCells = data.cells !== undefined && typeof data.cells === 'object'
      const isLayout = kind === 'layout' || (kind === null && hasCells)
      const isReplay = kind === 'replay' && Array.isArray(data.timeline)

      if (mode === 'layout') {
        // 拒绝 kind 为 replay 等其他已知类型；缺省 kind 时严格校验 cells 结构
        if (!isLayout || (kind !== null && kind !== 'layout')) {
          get().showToast('请选择布局文件（kind: layout）')
          return
        }
        const state = get()
        if (state.stage !== 'setup') {
          get().showToast('请在布阵阶段调入布局')
          return
        }
        if (!isSetupEditable(state)) {
          get().showToast('当前阵型不可修改')
          return
        }
        const cells = data.cells as RelativeLayout | undefined
        if (!cells) {
          get().showToast('布局文件格式不正确')
          return
        }
        const layout = fromRelativeLayout(state.setupSeat, cells)
        const errors = validateLayout(state.setupSeat, layout)
        if (errors.length) {
          get().showToast(errors[0].message)
          return
        }
        set({
          ...commitSetupLayout(state, layout),
          modal: 'none',
        })
        get().showToast('布局调入成功')
        return
      }

      if (!isReplay) {
        get().showToast('请选择复盘文件（kind: replay）')
        return
      }
      if (get().settings.mode === 'online') {
        get().showToast('联机模式下不能调入复盘')
        return
      }
      // 复盘只记录已结束的历史对局，对局进行中不提供复盘入口
      if (get().stage === 'play') {
        get().showToast('对局进行中不能调入复盘')
        return
      }
      const rawTimeline = data.timeline
      if (
        !Array.isArray(rawTimeline) ||
        rawTimeline.length === 0 ||
        rawTimeline.length > MAX_IMPORT_TIMELINE_FRAMES
      ) {
        get().showToast('复盘文件格式不正确')
        return
      }
      // 白名单重建每帧快照（data#2）：剥离未知字段，导出 / 收录 / 克隆不再因深嵌套数据爆栈
      const timeline: GameState[] = []
      for (const snapshot of rawTimeline) {
        const clean = sanitizeGameState(snapshot)
        if (!clean) {
          get().showToast('复盘文件格式不正确')
          return
        }
        timeline.push(clean)
      }
      const last = timeline[timeline.length - 1]
      const maxStep = timeline.length - 1
      // 与 normalizeArchiveEvents 口径一致（data#7）：按有效事件数预检，无效占位不占上限
      const validEvents = normalizeArchiveEvents(data.events, maxStep, MAX_REPLAY_EVENTS + 1)
      if (validEvents.length > MAX_REPLAY_EVENTS) {
        get().showToast(`复盘事件数量过多（最多 ${MAX_REPLAY_EVENTS} 条），未能导入`)
        return
      }
      const events = validEvents.map((event) => ({
        ...event,
        id: (replayEventCounter += 1),
      }))
      const importedName = normalizeDisplayName(data.name, 24, '') || null
      // 按座位下标对齐的 4 位玩家名（空位保留 ''），避免双人局空座位被压缩后错位
      const importedNames = normalizeSeatPlayerNames(data.players, timeline)
      const importedPerspective =
        typeof data.perspective === 'number' &&
        Number.isInteger(data.perspective) &&
        data.perspective >= 0 &&
        data.perspective <= 3
          ? (data.perspective as Seat)
          : get().perspective
      set({
        game: cloneGame(last),
        timeline,
        marks: {},
        replayIndex: 0,
        replayForward: false,
        replayOrigin: 'import',
        replaySpeed: DEFAULT_REPLAY_SPEED,
        replayEvents: events,
        currentReplayId: null,
        importedReplayName: importedName,
        importedReplayFavorite: data.favorite === true,
        replayPlayerNames: importedNames.some((name) => name !== '') ? importedNames : null,
        gameInstanceId: null,
        comments: normalizeReplayComments(data.comments, maxStep),
        perspective: importedPerspective,
        stage: 'end',
        handoff: null,
        modal: 'none',
        autoPlay: false,
        selected: null,
        legalTargets: [],
        effect: null,
        systemLogs: ['已调入复盘文件'],
      })
      get().showToast('复盘调入成功')
    } catch {
      get().showToast('文件读取失败')
    }
  },

  exportReplay: () => {
    const state = get()
    const { stage, timeline, replayEvents, currentReplayId, replayArchive, importedReplayName, comments, perspective } = state
    if (stage !== 'end') {
      get().showToast('对局结束后才能导出复盘')
      return
    }
    if (timeline.length <= 1) {
      get().showToast('暂无可导出的对局')
      return
    }
    const archived = currentReplayId
      ? replayArchive.find((item) => item.id === currentReplayId)
      : undefined
    const name = archived?.name ?? importedReplayName ?? undefined
    const favorite = archived?.favorite ?? state.importedReplayFavorite
    const safeName = (name ?? new Date().toLocaleDateString()).replace(/[\\/:*?"<>|]/g, '_')
    if (
      !downloadJson(`四国军棋-复盘-${safeName}.json`, {
        version: 1,
        kind: 'replay',
        ...(name ? { name } : {}),
        favorite,
        comments: normalizeReplayComments(comments),
        perspective,
        players: replayDisplayNames(state),
        timeline,
        events: replayEvents,
      })
    ) {
      // 畸形数据序列化失败（data#2）不再静默中断：给出明确失败提示
      get().showToast('复盘数据异常，导出失败')
      return
    }
    get().showToast('复盘已导出')
  },

  addComment: (index, text) => {
    const state = get()
    if (state.replayIndex === null) return
    // 编辑过程保留原始文本（含空格）仅按字素截断，避免受控输入逐字写入时吞掉空格
    const value = truncateGrapheme(text, MAX_COMMENT_LENGTH)
    const comments = { ...state.comments }
    if (value) comments[index] = value
    else delete comments[index]
    set({ comments })
    if (!state.currentReplayId) return
    // 归档落盘按 trim 口径，纯空格评论不写入归档条目
    const stored = value.trim()
    // 归档来源的评论同步回写对应条目并落盘，刷新后不丢失
    const freshArchive = loadReplayArchive()
    let matched = false
    const next = freshArchive.map((item) => {
      if (item.id !== state.currentReplayId) return item
      const entryComments = { ...item.comments }
      if (stored) entryComments[index] = stored
      else delete entryComments[index]
      matched = true
      return { ...item, comments: entryComments }
    })
    if (!matched) return
    if (!saveReplayArchive(next)) {
      state.showToast('本机存储空间不足，评论未保存')
      return
    }
    set({ replayArchive: next })
  },

  onlineCreate: (visibility) => {
    const state = get()
    const name = getOnlineName()
    forgetRoom()
    leaveNetRoom(false)
    set({
      onlineConn: 'connecting',
      onlineError: null,
      onlineSessionEpoch: null,
      onlineRoomClosed: false,
      modal: 'online',
      ...(state.settings.mode === 'online'
        ? {}
        : { onlineReturnMode: state.settings.mode === 'ai' ? ('ai' as const) : ('hotseat' as const) }),
      roomId: null,
      roomStatus: null,
      roomSeats: emptyRoomSeats(),
      roomParticipants: emptyRoomParticipants(),
      mySeat: null,
      hostSeat: null,
      turnDeadline: null,
      onlineVotes: emptyVotes(),
      roomDuel: false,
      swapRequest: null,
      restartVotes: emptyReady(),
      takeover: emptyReady(),
      roomSpectators: [],
      chatMessages: [],
      spectating: false,
      drawRequester: null,
      drawDeadline: null,
    })
    sendNet({ type: 'create', name, visibility, token: getToken(), version: RULES_VERSION })
  },

  onlineJoin: (roomId) => {
    const id = cleanRoomCode(roomId)
    if (!id) return
    const state = get()
    const name = getOnlineName()
    forgetRoom()
    leaveNetRoom(false)
    set({
      onlineConn: 'connecting',
      onlineError: null,
      onlineSessionEpoch: null,
      onlineRoomClosed: false,
      modal: 'online',
      ...(state.settings.mode === 'online'
        ? {}
        : { onlineReturnMode: state.settings.mode === 'ai' ? ('ai' as const) : ('hotseat' as const) }),
      roomId: null,
      roomStatus: null,
      roomSeats: emptyRoomSeats(),
      roomParticipants: emptyRoomParticipants(),
      mySeat: null,
      hostSeat: null,
      turnDeadline: null,
      onlineVotes: emptyVotes(),
      roomDuel: false,
      swapRequest: null,
      restartVotes: emptyReady(),
      takeover: emptyReady(),
      roomSpectators: [],
      chatMessages: [],
      spectating: false,
      drawRequester: null,
      drawDeadline: null,
    })
    sendNet({ type: 'join', roomId: id, name, token: getToken(), version: RULES_VERSION })
  },

  onlineSpectate: (roomId) => {
    const id = cleanRoomCode(roomId)
    if (!id) return
    const state = get()
    const name = getOnlineName()
    forgetRoom()
    leaveNetRoom(false)
    set({
      onlineConn: 'connecting',
      onlineError: null,
      onlineSessionEpoch: null,
      onlineRoomClosed: false,
      modal: 'online',
      ...(state.settings.mode === 'online'
        ? {}
        : { onlineReturnMode: state.settings.mode === 'ai' ? ('ai' as const) : ('hotseat' as const) }),
      roomId: null,
      roomStatus: null,
      roomSeats: emptyRoomSeats(),
      roomParticipants: emptyRoomParticipants(),
      mySeat: null,
      hostSeat: null,
      turnDeadline: null,
      onlineVotes: emptyVotes(),
      roomDuel: false,
      swapRequest: null,
      restartVotes: emptyReady(),
      takeover: emptyReady(),
      roomSpectators: [],
      chatMessages: [],
      spectating: false,
      drawRequester: null,
      drawDeadline: null,
    })
    sendNet({
      type: 'join',
      roomId: id,
      name,
      token: getToken(),
      version: RULES_VERSION,
      spectate: true,
    })
  },

  onlineReconnect: () => {
    set({ onlineConn: 'connecting', onlineError: null })
    reconnectNet()
  },

  refreshRooms: () => {
    sendNet({ type: 'rooms' })
  },

  sendChat: (text) => {
    const trimmed = truncateGrapheme(text.trim(), MAX_COMMENT_LENGTH)
    if (!trimmed) return
    if (get().roomId === null) return
    sendNet({ type: 'chat', text: trimmed })
  },

  onlineLeave: () => {
    const state = get()
    // 对局中主动退出视为逃跑，播放失败音
    if (state.roomStatus === 'play' && !state.spectating && state.mySeat !== null) {
      playSound('dead', state.settings)
    }
    leaveNetRoom()
    const returnMode: 'ai' | 'hotseat' = state.onlineReturnMode === 'ai' ? 'ai' : 'hotseat'
    const settings = { ...state.settings, mode: returnMode }
    saveSettings(settings)
    set(localStateAfterOnlineExit(state, settings))
  },

  onlineExitReplaced: () => {
    const state = get()
    // 旧标签页被同令牌新标签页接管：只断开本页连接并从内存退出，
    // 不清理共享 ROOM_KEY、不回写共享 settings，也不播放主动逃跑的失败音，避免破坏新标签页的会话
    detachNetRoom()
    const returnMode: 'ai' | 'hotseat' = state.onlineReturnMode === 'ai' ? 'ai' : 'hotseat'
    const settings = { ...state.settings, mode: returnMode }
    set(localStateAfterOnlineExit(state, settings))
  },

  onlineRename: (name) => {
    const trimmed = truncateGrapheme(name.trim(), MAX_PLAYER_NAME_LENGTH)
    if (!trimmed) return
    if (get().roomId === null) return
    sendNet({ type: 'rename', name: trimmed })
  },

  onlineSwap: (targetSeat) => {
    const state = get()
    if (state.roomStatus !== 'setup' || state.mySeat === null) return
    if (targetSeat === state.mySeat) return
    sendNet({ type: 'swap-request', targetSeat })
  },

  onlineSwapRespond: (accept) => {
    if (get().swapRequest === null) return
    sendNet({ type: 'swap-response', accept })
  },

  onlineVote: (agree) => {
    if (get().drawRequester === null) return
    sendNet({ type: 'draw-vote', agree })
  },

  onlineTakeover: (seat, enabled) => {
    const state = get()
    if (state.mySeat === null || state.spectating) return
    sendNet({ type: 'takeover', seat, enabled })
  },

  onlineRestart: () => {
    const state = get()
    if (state.mySeat === null) return
    sendNet({ type: 'restart' })
  },

  applyNetSnapshot: (snapshot, connectionEpoch) => {
    if (snapshot.version !== RULES_VERSION) {
      // 旧页面仍在使用过期的走子规则，强制刷新一次获取新代码
      try {
        const key = `junqi.online.reload.${RULES_VERSION}`
        if (sessionStorage.getItem(key) !== '1') {
          sessionStorage.setItem(key, '1')
          window.location.reload()
        }
      } catch {
        // 忽略隐私模式下的存储失败
      }
      return
    }
    const state = get()
    const epoch = connectionEpoch ?? currentConnectionEpoch()
    // 房间 / 会话归属守卫：退出房间、被接管或晚于当前连接的旧快照必须丢弃，
    // 合法进入房间（含重连）的首个快照仍能建立 / 续接会话
    if (state.onlineRoomClosed) return
    if (state.roomId !== null) {
      if (state.roomId !== snapshot.roomId) return
      if (
        connectionEpoch !== undefined &&
        state.onlineSessionEpoch !== null &&
        connectionEpoch < state.onlineSessionEpoch
      ) {
        return
      }
    }
    const you = snapshot.you
    // 仅座位快照中的令牌可写入共享座位凭证；旁观快照（you === null）不得覆盖本地令牌
    if (you !== null && snapshot.yourToken) setToken(snapshot.yourToken)
    const profiles = state.profiles.map((profile) => {
      const info = snapshot.seats[profile.seat]
      return info && info.name !== profile.name ? { ...profile, name: info.name } : profile
    })
    rememberRoom(
      snapshot.roomId,
      you === null ? getOnlineName() : seatName(profiles, you),
      you === null,
    )

    const onlineSettings = {
      ...state.settings,
      mode: 'online' as const,
      visibility: snapshot.visibility,
    }
    if (
      state.settings.mode !== 'online' ||
      state.settings.visibility !== snapshot.visibility
    ) {
      saveSettings(onlineSettings)
    }
    const base = {
      settings: onlineSettings,
      onlineConn: 'open' as NetStatus,
      onlineError: null,
      onlineSessionEpoch: epoch,
      onlineRoomClosed: false,
      roomId: snapshot.roomId,
      roomStatus: snapshot.status,
      roomSeats: snapshot.seats,
      roomParticipants: snapshot.matchParticipants ?? [],
      roomSpectators: snapshot.spectators ?? [],
      mySeat: you,
      spectating: you === null,
      hostSeat: snapshot.host,
      turnDeadline: snapshot.deadline,
      onlineVotes: snapshot.drawVotes,
      drawDeadline: snapshot.drawDeadline ?? null,
      roomDuel: Boolean(snapshot.duel),
      swapRequest: snapshot.swapRequest ?? null,
      restartVotes: snapshot.restartVotes ?? emptyReady(),
      takeover: snapshot.takeover ?? emptyReady(),
      chatMessages: snapshot.chat ?? [],
      strikes: snapshot.strikes,
      drawRequester: snapshot.drawRequester,
      perspective:
        you === null ? state.perspective : state.mySeat === you ? state.perspective : you,
      profiles,
      systemLogs: snapshot.logs,
      localModalPausedAt: null,
    }

    if (snapshot.status === 'setup') {
      if (you === null) {
        const modal: ModalKind =
          state.modal === 'swap' || state.modal === 'result' || state.modal === 'draw'
            ? 'none'
            : state.modal
        set({
          ...base,
          stage: 'setup',
          layouts: snapshot.layouts,
          confirmed: snapshot.confirmed,
          setupSelected: null,
          setupErrors: [],
          setupHistory: emptySetupHistory(),
          setupBaseline: null,
          setupFocusNode: null,
          setupRisks: [],
          lastDispatchSeat: null,
          game: null,
          timeline: [],
          ...freshReplayPatch(),
          gameInstanceId: null,
          handoff: null,
          selected: null,
          legalTargets: [],
          effect: null,
          lastScores: null,
          lastScoreNote: null,
          modal,
        })
        return
      }
      // 轮询快照里未提交的自家阵型为空，保留本地正在调整的阵型，避免被其他玩家提交时重置
      const localMine =
        state.mySeat !== null && state.mySeat !== you
          ? fromRelativeLayout(you, toRelativeLayout(state.mySeat, state.layouts[state.mySeat] ?? {}))
          : state.layouts[you]
      const snapshotMine = snapshot.layouts[you] ?? {}
      const mine =
        Object.keys(snapshotMine).length > 0
          ? snapshotMine
          : state.roomStatus === 'setup' && Object.keys(localMine ?? {}).length > 0
            ? localMine
            : createAiLayout(you)
      const layouts = { ...snapshot.layouts, [you]: mine }
      const request = snapshot.swapRequest ?? null
      const swapInvolved =
        request !== null && (request.from === you || request.to === you)
      const modal: ModalKind = swapInvolved
        ? 'swap'
        : state.modal === 'swap' || state.modal === 'result' || state.modal === 'draw'
          ? 'none'
          : state.modal
      const sameEditingSession =
        state.roomId === snapshot.roomId &&
        state.mySeat === you &&
        state.roomStatus === 'setup' &&
        state.stage === 'setup' &&
        state.settings.mode === 'online' &&
        !state.confirmed[you]
      const setupPatch = snapshot.confirmed[you]
        ? {
            setupHistory: emptySetupHistory(),
            setupBaseline: null,
            setupFocusNode: null,
            setupRisks: [] as LayoutRisk[],
            setupErrors: [] as SetupValidationError[],
            setupSelected: null,
          }
        : sameEditingSession
          ? { setupSelected: null }
          : {
              ...setupSessionFor(you, mine),
              setupErrors: [] as SetupValidationError[],
              setupSelected: null,
            }
      set({
        ...base,
        stage: 'setup',
        layouts,
        confirmed: snapshot.confirmed,
        setupSeat: you,
        ...setupPatch,
        lastDispatchSeat: null,
        game: null,
        timeline: [],
        ...freshReplayPatch(),
        gameInstanceId: null,
        handoff: null,
        selected: null,
        legalTargets: [],
        effect: null,
        lastScores: null,
        lastScoreNote: null,
        modal,
      })
      return
    }

    const incoming = snapshot.game
    if (!incoming) return
    const sameRoom = state.roomId === snapshot.roomId
    const sameOnlineSession = sameRoom && state.settings.mode === 'online'
    // 只有从本地/其他房间进入本房间时才重置复盘附属状态；同一房间内的后续快照必须保留
    // 玩家正在写的评论、标记、播放设置与归档指针
    const enteringRoom = !sameOnlineSession
    // 只与当前房间的上一帧局面比较，避免首次进入 / 换房时误判出局
    const previousGame = sameRoom ? state.game : null

    let timeline = state.timeline
    if (snapshot.timeline) {
      timeline = snapshot.timeline
    } else if (!sameOnlineSession || state.stage !== 'play' || timeline.length === 0) {
      timeline = [cloneGame(incoming)]
    } else {
      timeline = mergeOnlineTimeline(timeline, incoming, sameOnlineSession)
    }

    const previousRecordIndex = previousGame?.record?.index ?? 0
    const recordAdvanced =
      Boolean(incoming.record) &&
      incoming.record?.index !== previousRecordIndex &&
      snapshot.status === 'play'
    const flagOwner = flagOwnerOfRecord(incoming.record)
    const newlyEliminated = previousGame
      ? ([0, 1, 2, 3] as const).filter(
          (seat) => incoming.eliminated[seat] && !previousGame.eliminated[seat],
        )
      : []
    const noMoveEliminated = newlyEliminated.filter((seat) => seat !== flagOwner)
    let effect = state.effect
    if (incoming.record && incoming.record.index !== previousRecordIndex) {
      effect = {
        id: (effectCounter += 1),
        kind: effectForOutcome(incoming.record),
        nodeId: incoming.record.to,
      }
      playOutcomeSound(incoming, state.settings)
      if (effectTimer) window.clearTimeout(effectTimer)
      const effectId = effect.id
      effectTimer = window.setTimeout(() => {
        if (get().effect?.id === effectId) set({ effect: null })
      }, 900)
    }

    const finished = snapshot.status === 'end' || incoming.winner !== null
    const alreadyEnd = sameRoom && state.stage === 'end' && state.game?.winner != null
    const keepReplay = alreadyEnd && state.replayIndex !== null
    // 只有亲历本房间从对局进行到结束的客户端才累计收藏进度，旁观、换房与重连不重复计数
    const recordProgress =
      finished &&
      !alreadyEnd &&
      state.roomId === snapshot.roomId &&
      state.stage === 'play' &&
      you !== null
    const progressResult = recordProgress
      ? finishedProgress(state.progress, you, incoming.winner, timeline, incoming.teams)
      : null

    if (state.roomStatus === 'setup' && you !== null && snapshot.status === 'play') {
      playSound('begin', state.settings)
    }
    // 只有日志连续增长时才用于判断是否有人投降 / 逃跑 / 判负结束
    const logsContinuous =
      sameRoom &&
      state.roomStatus === 'play' &&
      state.stage === 'play' &&
      snapshot.logs.length >= state.systemLogs.length
    const newLogs = logsContinuous ? snapshot.logs.slice(state.systemLogs.length) : []
    // 复盘事件由服务端随操作序列归档，旁观者、后加入与重连玩家也能拿到完整步号
    const maxStep = Math.max(0, timeline.length - 1)
    const seatNames = profiles.map((profile) => profile.name)
    const replayEvents = (snapshot.replayEvents ?? []).map((event, index): ReplayEvent => {
      const kind = resolveReplayEventKind(event, seatNames)
      const seat = resolveReplayEventSeat(event, seatNames)
      const mapped: ReplayEvent = {
        id: index + 1,
        step: Math.max(0, Math.min(event.step, maxStep)),
        text: event.text,
        kind,
      }
      // 服务端明确的 seat:null 持久化为 null，避免后续归档/载入被文本回退误归属；
      // 旧数据缺省 seat 时保留改进文本推断的结果
      if (event.seat !== undefined) mapped.seat = event.seat
      else if (seat !== null) mapped.seat = seat
      return mapped
    })
    const defeatEnded =
      sameRoom &&
      state.roomStatus === 'play' &&
      finished &&
      !alreadyEnd &&
      newLogs.some((line) => line.includes('投降') || line.includes('逃跑') || line.includes('判负'))
    if (defeatEnded) {
      playSound('dead', state.settings)
    } else if (
      noMoveEliminated.length > 0 &&
      state.roomStatus === 'play' &&
      state.stage === 'play'
    ) {
      // 联机无棋可走淘汰：有走子时等走子 / 战斗音播完，跳过导致时立即播放
      const recordChanged =
        Boolean(incoming.record) && (incoming.record?.index ?? 0) !== previousRecordIndex
      window.setTimeout(
        () => playSound('dead', state.settings),
        recordChanged ? eliminationSoundDelay(incoming) : 0,
      )
    }
    let modal: ModalKind
    if (finished) {
      modal = alreadyEnd
        ? state.modal === 'draw' || state.modal === 'swap'
          ? 'none'
          : state.modal
        : 'result'
    } else if (snapshot.drawRequester !== null) {
      // 只在求和请求刚出现时自动弹窗；玩家主动关闭或切到其他弹窗后，后续快照不再强行弹回
      const drawJustArrived = !sameRoom || state.drawRequester === null
      modal = drawJustArrived
        ? 'draw'
        : state.modal === 'draw'
          ? 'draw'
          : state.modal === 'result' || state.modal === 'swap'
            ? 'none'
            : state.modal
    } else {
      modal =
        state.modal === 'draw' || state.modal === 'result' || state.modal === 'swap'
          ? 'none'
          : state.modal
    }

    const continuingOnlineGame =
      state.settings.mode === 'online' &&
      state.roomId === snapshot.roomId &&
      (state.roomStatus === 'play' || state.roomStatus === 'end') &&
      (state.stage === 'play' || state.stage === 'end') &&
      Boolean(state.gameInstanceId)
    set({
      ...base,
      ...(enteringRoom ? freshReplayPatch() : {}),
      stage: finished ? 'end' : 'play',
      game: incoming,
      timeline,
      moveSeq: recordAdvanced ? state.moveSeq + 1 : state.moveSeq,
      progress: progressResult?.saved ? progressResult.progress : state.progress,
      replayIndex: keepReplay ? state.replayIndex : null,
      replayOrigin: keepReplay ? state.replayOrigin : null,
      replayPlayerNames: keepReplay ? state.replayPlayerNames : null,
      gameInstanceId: continuingOnlineGame
        ? state.gameInstanceId
        : nextGameInstanceId('online'),
      replayEvents,
      handoff: null,
      paused: false,
      pausedAt: null,
      selected: null,
      legalTargets: [],
      effect,
      modal,
      lastScores: snapshot.scores,
      lastScoreNote: snapshot.scoreNote,
    })

    if (progressResult?.saved && progressResult.newlyUnlocked.length > 0) {
      get().showToast(unlockToastMessage(progressResult.newlyUnlocked))
    }
    if (
      finished &&
      !alreadyEnd &&
      sameRoom &&
      state.roomStatus === 'play' &&
      state.stage === 'play'
    ) {
      window.setTimeout(
        () => playSound(incoming.winner === 'draw' ? 'lose' : 'win', state.settings),
        360,
      )
    }
  },
}))

const buildAutosaveDraft = (state: JunqiStore): LocalAutosaveDraft | null => {
  if (state.settings.mode === 'online' || state.stage !== 'play' || !state.game) return null
  if (state.game.winner !== null || state.replayIndex !== null) return null
  const mode = state.settings.mode
  if (mode !== 'ai' && mode !== 'hotseat') return null
  const paused = state.paused && state.pausedAt !== null && !state.handoff
  const clockFrozen = state.localModalPausedAt !== null && !state.handoff
  // 弹窗冻结期间时钟停在 localModalPausedAt，与 TurnClock 口径一致，避免刷新后剩余时间被扣掉弹窗停留时长
  const effectiveNow =
    paused && state.pausedAt !== null
      ? state.pausedAt
      : clockFrozen && state.localModalPausedAt !== null
        ? state.localModalPausedAt
        : Date.now()
  const handoffResumeElapsed = state.handoff
    ? typeof state.handoff.resumeElapsedMs === 'number' &&
      Number.isFinite(state.handoff.resumeElapsedMs)
      ? Math.max(0, Math.min(LOCAL_TURN_MS, state.handoff.resumeElapsedMs))
      : 0
    : 0
  const turnRemainingMs = state.handoff
    ? LOCAL_TURN_MS - handoffResumeElapsed
    : Math.max(0, Math.min(LOCAL_TURN_MS, LOCAL_TURN_MS - (effectiveNow - state.turnStartedAt)))
  return {
    mode,
    battleSettings: {
      mode,
      visibility: state.settings.visibility,
      wordMode: state.settings.wordMode,
      autoRotate: state.settings.autoRotate,
      aiDifficulty: state.settings.aiDifficulty,
      aiTimeBudgetMs: state.settings.aiTimeBudgetMs,
    },
    game: state.game,
    timeline: state.timeline,
    layouts: state.layouts,
    marks: state.marks,
    replayEvents: state.replayEvents,
    systemLogs: state.systemLogs,
    strikes: state.strikes,
    perspective: state.perspective,
    handoff: state.handoff,
    paused,
    turnRemainingMs,
    clockFrozen: clockFrozen ? true : undefined,
    instanceId: state.gameInstanceId ?? undefined,
    ownerTabId: getTabId(),
  }
}

let lastAutosaveRefs: unknown[] | null = null
let lastAutosaveFailed = false
const writeAutosave = (state: JunqiStore): void => {
  const draft = buildAutosaveDraft(state)
  if (!draft) return
  saveTabAutosaveBackup(draft)
  const saved = saveAutosave(draft)
  if (!saved && !lastAutosaveFailed) {
    lastAutosaveFailed = true
    useJunqi.getState().showToast('本机存储空间不足，当前对局进度无法保存')
  } else if (saved) {
    lastAutosaveFailed = false
  }
}
useJunqi.subscribe((state, prev) => {
  const justEndedLiveGame =
    state.stage === 'end' &&
    prev.stage === 'play' &&
    state.game?.winner != null &&
    state.replayOrigin === null
  if (justEndedLiveGame) {
    // perf#2：终局瞬间先清理本局自动存档再写归档。归档体积接近预算时，
    // 旧自动存档占用的配额会导致归档写入失败且不再重试；先清理可释放配额。
    // 结算存档（winner != null）本来就无法通过 loadAutosave 恢复，提前清理不丢失任何可恢复进度。
    clearAutosave()
    clearTabAutosaveBackup()
  }
  // 实时对局（单机 / 热座 / 联机）首次进入结算时自动收录到最近对局，按实例标识防重复
  if (justEndedLiveGame && state.game) {
    // 以磁盘最新归档为基础合并，避免其他标签页的重命名 / 收藏 / 删除被陈旧内存覆盖
    const freshArchive = loadReplayArchive()
    const alreadyArchived =
      Boolean(state.gameInstanceId) &&
      freshArchive.some((item) => item.instanceId === state.gameInstanceId)
    if (!alreadyArchived) {
      const entry = createArchivedReplay(
        {
          createdAt: Date.now(),
          mode: state.settings.mode,
          playerNames: state.profiles.map((profile) => profile.name),
          moveCount: state.game.moveCount,
          winner: state.game.winner,
          favorite: false,
          rulesVersion: RULES_VERSION,
          timeline: state.timeline,
          events: state.replayEvents,
          comments: state.comments,
          perspective: progressViewerSeat(state) ?? state.perspective,
          instanceId: state.gameInstanceId ?? undefined,
        },
        freshArchive,
      )
      const nextArchive = pruneArchiveByBudget(
        addArchivedReplay(freshArchive, entry, REPLAY_ARCHIVE_LIMIT),
      )
      if (nextArchive.some((item) => item.id === entry.id)) {
        if (saveReplayArchive(nextArchive)) {
          useJunqi.setState({ replayArchive: nextArchive, currentReplayId: entry.id })
        } else {
          notifyStorageFailureLater('本机存储空间不足，未能收录本局复盘')
        }
      }
    }
  }
  if (state.settings.mode === 'online') {
    if (prev.settings.mode !== 'online') {
      clearAutosave()
      clearTabAutosaveBackup()
    }
    lastAutosaveRefs = null
    return
  }
  if (state.stage === 'end') {
    if (prev.stage !== 'end') {
      clearAutosave()
      clearTabAutosaveBackup()
    }
    lastAutosaveRefs = null
    return
  }
  if (state.stage !== 'play' || !state.game || state.game.winner !== null || state.replayIndex !== null) {
    lastAutosaveRefs = null
    return
  }
  const refs = [
    state.game,
    state.timeline,
    state.layouts,
    state.marks,
    state.replayEvents,
    state.systemLogs,
    state.strikes,
    state.perspective,
    state.handoff,
    state.paused,
    state.pausedAt,
    state.localModalPausedAt,
    state.modal,
    state.turnStartedAt,
    state.settings.mode,
    state.settings.visibility,
    state.settings.wordMode,
    state.settings.autoRotate,
    state.settings.aiDifficulty,
    state.settings.aiTimeBudgetMs,
  ]
  if (lastAutosaveRefs && refs.every((ref, index) => ref === lastAutosaveRefs?.[index])) return
  lastAutosaveRefs = refs
  writeAutosave(state)
})

// 页面隐藏 / 卸载时立即落盘当前剩余时间，避免刷新后回满；online 与非 play 阶段由 buildAutosaveDraft 直接跳过
const flushAutosaveCheckpoint = () => {
  const state = useJunqi.getState()
  const draft = buildAutosaveDraft(state)
  if (!draft) return
  const shared = loadAutosave()
  // 公共存档仍属于其他标签页时只刷新本页备份，不抢占公共存档所有权；
  // 否则刷新前的 pagehide 会把共享存档 ownerTabId 改成本页，导致 D-07 跨标签冲突选择弹窗失效
  if (shared?.ownerTabId && shared.ownerTabId !== getTabId()) {
    saveTabAutosaveBackup(draft)
    return
  }
  writeAutosave(state)
}
let autosaveCheckpointBound = false
if (
  typeof window !== 'undefined' &&
  typeof window.addEventListener === 'function' &&
  typeof document !== 'undefined' &&
  typeof document.addEventListener === 'function' &&
  !autosaveCheckpointBound
) {
  autosaveCheckpointBound = true
  window.addEventListener('pagehide', flushAutosaveCheckpoint)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAutosaveCheckpoint()
  })
}

// 多标签页同步：其他标签页写入本应用存储后，重新从磁盘载入归档 / 布局库 / 昵称 / 设置 / 自动存档，
// 避免陈旧内存数组整包覆盖或复活已删除数据。
const STORAGE_SYNC_KEYS = new Set([
  REPLAY_ARCHIVE_KEY,
  'junqi.layouts.v1',
  'junqi.profiles.v1',
  'junqi.settings.v2',
  'junqi.settings.v1',
  AUTOSAVE_KEY,
])

const mergeSyncedSettings = (current: JunqiStore, stored: Settings): Settings => {
  const isOnlineTab = current.settings.mode === 'online' || current.roomId !== null
  const hasLiveLocalGame =
    !isOnlineTab && current.stage === 'play' && current.game !== null
  if (isOnlineTab) {
    // 联机标签页只同步视觉 / 音效等外围设置，模式与房间对战设置始终以当前联机会话为准，
    // 避免其他本地标签页写入 hotseat / ai 设置后把联机局误当本地局
    return {
      ...stored,
      mode: 'online',
      visibility: current.settings.visibility,
      wordMode: current.settings.wordMode,
      autoRotate: current.settings.autoRotate,
      aiDifficulty: current.settings.aiDifficulty,
      aiTimeBudgetMs: current.settings.aiTimeBudgetMs,
    }
  }
  if (hasLiveLocalGame) {
    // 进行中的本地对局不被其他标签页直接改写明暗度 / 模式等对战设置，避免无交接幕布地切暗棋
    return {
      ...stored,
      mode: current.settings.mode,
      visibility: current.settings.visibility,
      wordMode: current.settings.wordMode,
      autoRotate: current.settings.autoRotate,
      aiDifficulty: current.settings.aiDifficulty,
      aiTimeBudgetMs: current.settings.aiTimeBudgetMs,
    }
  }
  // 本地布阵 / 大厅标签页不接受其他标签页的 online 模式写入，保持本地状态
  return stored.mode === 'online' ? { ...stored, mode: current.settings.mode } : stored
}

const syncPersistentStateFromStorage = () => {
  const current = useJunqi.getState()
  const storedSettings = loadSettings()
  const isOnlineTab = current.settings.mode === 'online' || current.roomId !== null
  const settings = mergeSyncedSettings(current, storedSettings)
  useJunqi.setState({
    replayArchive: loadReplayArchive(),
    savedLayouts: loadSavedLayouts(),
    // 联机模式玩家名来自房间快照与联机昵称，不被本地其它标签页的昵称修改覆盖
    profiles: isOnlineTab ? current.profiles : loadProfiles(),
    settings,
  })
  if (
    !isOnlineTab &&
    current.stage === 'setup' &&
    current.modal === 'none' &&
    current.resumeCandidate === null &&
    current.resumeShared === null
  ) {
    const shared = loadAutosave()
    const sharedFromOtherTab = Boolean(
      shared?.ownerTabId && shared.ownerTabId !== getTabId(),
    )
    if (sharedFromOtherTab) return
    useJunqi.setState({ resumeCandidate: shared ?? loadTabAutosaveBackup() })
  }
}

const handleStorageSync = (event: StorageEvent) => {
  if (event.key === null || STORAGE_SYNC_KEYS.has(event.key)) {
    syncPersistentStateFromStorage()
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', handleStorageSync)
}

setNetHandlers({
  onSnapshot: (snapshot, epoch) => useJunqi.getState().applyNetSnapshot(snapshot, epoch),
  onError: (message, code) => {
    const state = useJunqi.getState()
    if (code === 'session-replaced') {
      // 同一座位在其他标签页登录：本页只清理自身连接与内存状态并恢复本地模式，
      // 不写共享 localStorage、不清除房间重连记录、不播放逃跑失败音
      if (state.settings.mode === 'online' || state.roomId !== null) {
        state.onlineExitReplaced()
      }
      useJunqi.setState({ onlineError: message })
      useJunqi.getState().showToast(message)
      return
    }
    if (message.includes('版本已更新') || message.includes('刷新页面')) {
      try {
        const key = `junqi.online.reload.${RULES_VERSION}`
        if (sessionStorage.getItem(key) !== '1') {
          sessionStorage.setItem(key, '1')
          window.location.reload()
          return
        }
      } catch {
        // 忽略隐私模式下的存储失败
      }
    }
    useJunqi.setState({
      onlineError: message,
      ...(state.roomId === null && state.settings.mode === 'online' ? { modal: 'online' } : {}),
    })
    state.showToast(message)
  },
  onStatus: (status) => {
    useJunqi.setState({ onlineConn: status })
    if (status === 'closed' && useJunqi.getState().roomId) {
      useJunqi.getState().showToast('联机连接已断开，正在尝试重连')
    }
  },
  onRoomList: (rooms) => {
    useJunqi.setState({ roomList: rooms })
  },
})

restoreSession(initialSettings.mode === 'online')

export const visibleLayoutErrorNodes = (errors: SetupValidationError[]) =>
  layoutErrorsForNodes(errors)
