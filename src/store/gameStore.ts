import { create } from 'zustand'
import { applyMove, cloneGame, createGame } from '../game/engine'
import { computeScores } from '../game/levels'
import { findMovePath, getLegalMoves } from '../game/moves'
import { teamOf } from '../game/pieces'
import {
  createRandomLayout,
  createRandomLayouts,
  fromRelativeLayout,
  layoutErrorsForNodes,
  swapLayoutPieces,
  toRelativeLayout,
  validateLayout,
  type RelativeLayout,
} from '../game/setup'
import type {
  GameState,
  Layout,
  MoveRecord,
  PlayerProfile,
  Seat,
  Settings,
  SetupValidationError,
} from '../game/types'
import {
  downloadJson,
  loadProfiles,
  loadSavedLayouts,
  loadSettings,
  readFileJson,
  resetProfiles,
  saveProfiles,
  saveSavedLayouts,
  saveSettings,
  type SavedLayout,
} from '../lib/storage'
import { playSound, type SoundKind } from '../lib/sound'
import { nodesById } from '../game/board'

export type Stage = 'setup' | 'play' | 'end'
export type ModalKind =
  | 'none'
  | 'settings'
  | 'help'
  | 'layouts'
  | 'result'
  | 'importLayout'
  | 'importReplay'
export type ReplayOrigin = 'live' | 'import'
export interface HandoffState {
  seat: Seat
  kind: 'setup' | 'play'
}
export interface BoardEffect {
  id: number
  kind: 'move' | 'capture' | 'boom' | 'flag'
  nodeId: string
}

interface JunqiStore {
  stage: Stage
  settings: Settings
  profiles: PlayerProfile[]
  layouts: Record<Seat, Layout>
  confirmed: Record<Seat, boolean>
  setupSeat: Seat
  setupSelected: string | null
  setupErrors: SetupValidationError[]
  lastDispatchSeat: Seat | null
  game: GameState | null
  timeline: GameState[]
  replayIndex: number | null
  replayOrigin: ReplayOrigin | null
  selected: string | null
  legalTargets: string[]
  perspective: Seat
  handoff: HandoffState | null
  modal: ModalKind
  toast: string | null
  comments: Record<number, string>
  effect: BoardEffect | null
  autoPlay: boolean
  lastScores: Record<Seat, number> | null
  lastScoreNote: string | null
  savedLayouts: SavedLayout[]
  systemLogs: string[]

  newGame: () => void
  randomizeSetup: () => void
  randomizeAllAndStart: () => void
  selectSetupNode: (nodeId: string) => void
  completeSetup: () => void
  cancelDispatch: () => void
  selectBoardNode: (nodeId: string) => void
  performMove: (to: string) => void
  dismissHandoff: () => void
  setPerspective: (seat: Seat) => void
  startReplay: () => void
  setReplayIndex: (index: number) => void
  exitReplay: () => void
  setAutoPlay: (value: boolean) => void
  toggleAutoPlay: () => void
  setSettings: (patch: Partial<Settings>) => void
  updateName: (seat: Seat, name: string) => void
  resetStats: () => void
  openModal: (modal: ModalKind) => void
  closeModal: () => void
  showToast: (message: string) => void
  saveLayoutToFile: () => void
  saveLayoutToLibrary: (name: string) => void
  applySavedLayout: (id: string) => void
  deleteSavedLayout: (id: string) => void
  importFile: (file: File, mode?: 'layout' | 'replay') => Promise<void>
  exportReplay: () => void
  addComment: (index: number, text: string) => void
}

const emptyConfirmed = (): Record<Seat, boolean> => ({ 0: false, 1: false, 2: false, 3: false })
const allConfirmed = (confirmed: Record<Seat, boolean>) =>
  confirmed[0] && confirmed[1] && confirmed[2] && confirmed[3]

const seatName = (profiles: PlayerProfile[], seat: Seat) =>
  profiles.find((profile) => profile.seat === seat)?.name ?? `玩家${seat + 1}`

let effectCounter = 0
let toastTimer: number | undefined
let effectTimer: number | undefined

const initialLayouts = createRandomLayouts()
const initialProfiles = loadProfiles()
const initialSettings = loadSettings()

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
    stage: 'play' as Stage,
    confirmed: { 0: true, 1: true, 2: true, 3: true } as Record<Seat, boolean>,
    handoff:
      settings.visibility === 'open'
        ? null
        : ({ seat: 0, kind: 'play' } as HandoffState),
    perspective: 0 as Seat,
    lastDispatchSeat: null,
    replayIndex: null,
    replayOrigin: null,
    selected: null,
    legalTargets: [] as string[],
    setupSelected: null,
    setupErrors: [] as SetupValidationError[],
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

const soundForOutcome = (record: MoveRecord | null): SoundKind => {
  if (!record) return 'move'
  if (record.outcome === 'bothDie') return 'boom'
  if (record.outcome === 'flagCaptured') return 'flag'
  if (record.outcome === 'attackerWins' || record.outcome === 'defenderWins') return 'capture'
  return 'move'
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
  layouts: initialLayouts,
  confirmed: emptyConfirmed(),
  setupSeat: 0,
  setupSelected: null,
  setupErrors: [],
  lastDispatchSeat: null,
  game: null,
  timeline: [],
  replayIndex: null,
  replayOrigin: null,
  selected: null,
  legalTargets: [],
  perspective: 0,
  handoff: null,
  modal: 'none',
  toast: null,
  comments: {},
  effect: null,
  autoPlay: false,
  lastScores: null,
  lastScoreNote: null,
  savedLayouts: loadSavedLayouts(),
  systemLogs: ['欢迎来到四国军棋 · 角色版', '新的一局开始，请依次布阵'],

  newGame: () => {
    const layouts = createRandomLayouts()
    set({
      stage: 'setup',
      layouts,
      confirmed: emptyConfirmed(),
      setupSeat: 0,
      setupSelected: null,
      setupErrors: [],
      lastDispatchSeat: null,
      game: null,
      timeline: [],
      replayIndex: null,
      replayOrigin: null,
      selected: null,
      legalTargets: [],
      perspective: 0,
      handoff: null,
      modal: 'none',
      comments: {},
      effect: null,
      lastScores: null,
      lastScoreNote: null,
      systemLogs: ['新的一局开始，请依次布阵'],
    })
  },

  randomizeSetup: () => {
    const { setupSeat, layouts } = get()
    set({
      layouts: { ...layouts, [setupSeat]: createRandomLayout(setupSeat) },
      setupSelected: null,
      setupErrors: [],
    })
    playSound('move', get().settings.sound)
  },

  randomizeAllAndStart: () => {
    const { settings, profiles, systemLogs } = get()
    const layouts = createRandomLayouts()
    set({
      layouts,
      ...startPartial(layouts, settings, profiles, [...systemLogs, '四家已随机布阵']),
    })
    playSound('win', settings.sound)
  },

  selectSetupNode: (nodeId) => {
    const { setupSeat, layouts, setupSelected, settings } = get()
    const node = nodesById[nodeId]
    if (!node || node.seat !== setupSeat) return
    const layout = layouts[setupSeat]
    if (!layout[nodeId]) return
    if (!setupSelected) {
      set({ setupSelected: nodeId })
      playSound('select', settings.sound)
      return
    }
    if (setupSelected === nodeId) {
      set({ setupSelected: null })
      return
    }
    const nextLayout = swapLayoutPieces(layout, setupSelected, nodeId)
    const errors = validateLayout(setupSeat, nextLayout)
    set({
      layouts: { ...layouts, [setupSeat]: nextLayout },
      setupSelected: null,
      setupErrors: errors,
    })
    playSound('move', settings.sound)
    if (errors.length) get().showToast(errors[0].message)
  },

  completeSetup: () => {
    const { setupSeat, layouts, confirmed, settings, profiles, systemLogs, perspective } = get()
    const errors = validateLayout(setupSeat, layouts[setupSeat])
    if (errors.length) {
      set({ setupErrors: errors })
      get().showToast(errors[0].message)
      return
    }
    const nextConfirmed = { ...confirmed, [setupSeat]: true }
    const logLine = `${seatName(profiles, setupSeat)} 完成布阵`

    if (allConfirmed(nextConfirmed)) {
      set(startPartial(layouts, settings, profiles, [...systemLogs, logLine]))
      playSound('win', settings.sound)
      return
    }

    const nextSeat = ((setupSeat + 1) % 4) as Seat
    set({
      confirmed: nextConfirmed,
      setupSeat: nextSeat,
      lastDispatchSeat: setupSeat,
      setupSelected: null,
      setupErrors: [],
      handoff: { seat: nextSeat, kind: 'setup' } as HandoffState,
      perspective: settings.autoRotate ? nextSeat : perspective,
      systemLogs: [...systemLogs, logLine],
    })
  },

  cancelDispatch: () => {
    const { stage, lastDispatchSeat, confirmed, settings, perspective, profiles, systemLogs } = get()
    if (stage !== 'setup' || lastDispatchSeat === null) return
    const seat = lastDispatchSeat
    set({
      confirmed: { ...confirmed, [seat]: false },
      setupSeat: seat,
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
    const { stage, game, replayIndex, handoff, selected, legalTargets, settings } = get()
    if (stage !== 'play' || !game || replayIndex !== null || handoff || game.winner !== null) return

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
      playSound('select', settings.sound)
      if (moves.length === 0) get().showToast('该棋子当前不能移动')
    } else {
      set({ selected: null, legalTargets: [] })
    }
  },

  performMove: (to) => {
    const state = get()
    const { game, selected, replayIndex, settings, profiles, timeline, systemLogs } = state
    if (!game || !selected || replayIndex !== null) return
    if (!state.legalTargets.includes(to)) return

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
    const extraLogs = newlyEliminated.map((seat) => `${seatName(profiles, seat)} 出局`)
    const baseLogs = [...systemLogs, ...extraLogs]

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
      saveProfiles(nextProfiles)
      set({
        game: next,
        timeline: nextTimeline,
        profiles: nextProfiles,
        stage: 'end',
        selected: null,
        legalTargets: [],
        effect,
        handoff: null,
        modal: 'result',
        lastScores: scores,
        lastScoreNote: note,
        systemLogs: [...baseLogs, `${winnerLabel(next.winner, nextProfiles)}。${note}`],
      })
      playSound(soundForOutcome(next.record), settings.sound)
      window.setTimeout(() => playSound(next.winner === 'draw' ? 'lose' : 'win', settings.sound), 360)
    } else {
      set({
        game: next,
        timeline: nextTimeline,
        selected: null,
        legalTargets: [],
        effect,
        handoff:
          settings.visibility === 'open'
            ? null
            : ({ seat: next.turn, kind: 'play' } as HandoffState),
        systemLogs: baseLogs,
      })
      playSound(soundForOutcome(next.record), settings.sound)
    }

    if (effectTimer) window.clearTimeout(effectTimer)
    effectTimer = window.setTimeout(() => {
      if (get().effect?.id === effect.id) set({ effect: null })
    }, 900)
  },

  dismissHandoff: () => {
    const { handoff, settings, perspective } = get()
    if (!handoff) return
    set({
      handoff: null,
      perspective: settings.autoRotate ? handoff.seat : perspective,
      effect: null,
      selected: null,
      legalTargets: [],
    })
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
      replayOrigin: replayOrigin ?? 'live',
      autoPlay: false,
      selected: null,
      legalTargets: [],
      handoff: null,
      modal: 'none',
      effect: null,
    })
  },

  setReplayIndex: (index) => {
    const { stage, timeline } = get()
    if (stage !== 'end') return
    const clamped = Math.max(0, Math.min(index, timeline.length - 1))
    set({
      replayIndex: clamped,
      selected: null,
      legalTargets: [],
      effect: null,
    })
  },

  exitReplay: () => {
    const { replayOrigin } = get()
    if (replayOrigin === 'import') {
      set({
        stage: 'setup',
        game: null,
        timeline: [],
        replayIndex: null,
        replayOrigin: null,
        autoPlay: false,
        selected: null,
        legalTargets: [],
        effect: null,
        modal: 'none',
        handoff: null,
        lastDispatchSeat: null,
      })
      return
    }
    set({
      replayIndex: null,
      replayOrigin: null,
      autoPlay: false,
      selected: null,
      legalTargets: [],
      effect: null,
      modal: 'none',
    })
  },

  setAutoPlay: (value) => set({ autoPlay: value }),

  toggleAutoPlay: () => {
    const { stage, autoPlay, replayIndex, timeline } = get()
    if (autoPlay) {
      set({ autoPlay: false })
      return
    }
    if (stage !== 'end') {
      get().showToast('对局结束后才能查看复盘')
      return
    }
    if (replayIndex === null && timeline.length <= 1) {
      get().showToast('暂无可复盘的走子记录')
      return
    }
    if (replayIndex === null) {
      set({
        replayIndex: 0,
        replayOrigin: 'live',
        autoPlay: true,
        selected: null,
        legalTargets: [],
        handoff: null,
        effect: null,
        modal: 'none',
      })
      return
    }
    set({ autoPlay: true })
  },

  setSettings: (patch) => {
    const next = { ...get().settings, ...patch }
    saveSettings(next)
    const { game, stage, handoff, perspective } = get()
    const nextHandoff =
      next.visibility === 'open'
        ? null
        : stage === 'play' && game && game.winner === null && !handoff
          ? ({ seat: game.turn, kind: 'play' } as HandoffState)
          : handoff
    set({
      settings: next,
      handoff: nextHandoff,
      perspective:
        next.autoRotate && stage === 'play' && game && next.visibility !== 'open'
          ? game.turn
          : perspective,
    })
  },

  updateName: (seat, name) => {
    const trimmed = name.trim().slice(0, 8)
    if (!trimmed) return
    const profiles = get().profiles.map((profile) =>
      profile.seat === seat ? { ...profile, name: trimmed } : profile,
    )
    saveProfiles(profiles)
    set({ profiles })
  },

  resetStats: () => {
    set({ profiles: resetProfiles() })
    get().showToast('战绩已重置')
  },

  openModal: (modal) => set({ modal }),
  closeModal: () => set({ modal: 'none' }),

  showToast: (message) => {
    set({ toast: message })
    if (toastTimer) window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => set({ toast: null }), 2200)
  },

  saveLayoutToFile: () => {
    const state = get()
    const seat = state.stage === 'setup' ? state.setupSeat : (state.game?.turn ?? state.perspective)
    const layout = state.layouts[seat]
    const cells = toRelativeLayout(seat, layout)
    const name = seatName(state.profiles, seat)
    downloadJson(`四国军棋-${name}-布阵.json`, {
      version: 1,
      kind: 'layout',
      name,
      seat,
      cells,
    })
    const saved: SavedLayout = {
      id: `${Date.now().toString(36)}-${seat}`,
      name: `${name}的布阵`,
      seat,
      createdAt: Date.now(),
      cells,
    }
    const nextSaved = [saved, ...state.savedLayouts].slice(0, 30)
    saveSavedLayouts(nextSaved)
    set({ savedLayouts: nextSaved })
    get().showToast('布局已导出并存入布局库')
  },

  saveLayoutToLibrary: (name) => {
    const state = get()
    const seat = state.stage === 'setup' ? state.setupSeat : (state.game?.turn ?? state.perspective)
    const cells = toRelativeLayout(seat, state.layouts[seat])
    const saved: SavedLayout = {
      id: `${Date.now().toString(36)}-${seat}`,
      name: name.trim() || `${seatName(state.profiles, seat)}的布阵`,
      seat,
      createdAt: Date.now(),
      cells,
    }
    const nextSaved = [saved, ...state.savedLayouts].slice(0, 30)
    saveSavedLayouts(nextSaved)
    set({ savedLayouts: nextSaved })
    get().showToast('布阵已保存到布局库')
  },

  applySavedLayout: (id) => {
    const state = get()
    if (state.stage !== 'setup') {
      get().showToast('请在布阵阶段应用布局')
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
    set({
      layouts: { ...state.layouts, [state.setupSeat]: layout },
      setupSelected: null,
      setupErrors: [],
      modal: 'none',
    })
    get().showToast(`已应用「${saved.name}」`)
  },

  deleteSavedLayout: (id) => {
    const nextSaved = get().savedLayouts.filter((item) => item.id !== id)
    saveSavedLayouts(nextSaved)
    set({ savedLayouts: nextSaved })
  },

  importFile: async (file, mode = 'layout') => {
    try {
      const data = (await readFileJson(file)) as Record<string, unknown>
      const isLayout = Boolean(data && (data.kind === 'layout' || data.cells))
      const isReplay = Boolean(data && data.kind === 'replay' && Array.isArray(data.timeline))

      if (mode === 'layout') {
        if (!isLayout) {
          get().showToast('请选择布局文件（kind: layout）')
          return
        }
        const state = get()
        if (state.stage !== 'setup') {
          get().showToast('请在布阵阶段调入布局')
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
          layouts: { ...state.layouts, [state.setupSeat]: layout },
          setupSelected: null,
          setupErrors: [],
          modal: 'none',
        })
        get().showToast('布局调入成功')
        return
      }

      if (!isReplay) {
        get().showToast('请选择复盘文件（kind: replay）')
        return
      }
      // 复盘只记录已结束的历史对局，对局进行中不提供复盘入口
      if (get().stage !== 'setup') {
        get().showToast('对局进行中不能调入复盘')
        return
      }
      const timeline = data.timeline as GameState[]
      if (!timeline.length || !timeline[0]?.board) {
        get().showToast('复盘文件格式不正确')
        return
      }
      const last = timeline[timeline.length - 1]
      set({
        game: cloneGame(last),
        timeline,
        replayIndex: 0,
        replayOrigin: 'import',
        stage: 'end',
        handoff: null,
        modal: 'none',
        autoPlay: false,
        selected: null,
        legalTargets: [],
        effect: null,
        systemLogs: [...get().systemLogs, '已调入复盘文件'],
      })
      get().showToast('复盘调入成功')
    } catch {
      get().showToast('文件读取失败')
    }
  },

  exportReplay: () => {
    const { stage, timeline, profiles } = get()
    if (stage !== 'end') {
      get().showToast('对局结束后才能导出复盘')
      return
    }
    if (timeline.length <= 1) {
      get().showToast('暂无可导出的对局')
      return
    }
    downloadJson(`四国军棋-复盘-${new Date().toLocaleDateString()}.json`, {
      version: 1,
      kind: 'replay',
      players: profiles.map((profile) => profile.name),
      timeline,
    })
    get().showToast('复盘已导出')
  },

  addComment: (index, text) => {
    set({ comments: { ...get().comments, [index]: text } })
  },
}))

export const visibleLayoutErrorNodes = (errors: SetupValidationError[]) =>
  layoutErrorsForNodes(errors)
