import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloneGame, createGame } from '../../game/engine'
import { createRandomLayouts, mulberry32 } from '../../game/setup'

const createMemoryStorage = (): Storage => {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

let localStore: Storage
let mod: typeof import('../gameStore')

beforeAll(async () => {
  localStore = createMemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { value: localStore, configurable: true })
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: createMemoryStorage(),
    configurable: true,
  })
  const noop = () => {}
  Object.defineProperty(globalThis, 'window', {
    value: {
      addEventListener: noop,
      removeEventListener: noop,
      setTimeout: () => 0,
      clearTimeout: noop,
      matchMedia: () => ({
        matches: false,
        addEventListener: noop,
        removeEventListener: noop,
      }),
      location: { reload: noop },
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'document', {
    value: {
      readyState: 'complete',
      visibilityState: 'visible',
      addEventListener: noop,
      removeEventListener: noop,
      createElement: () => ({ click: noop, href: '', download: '' }),
    },
    configurable: true,
  })
  URL.createObjectURL = () => 'blob:test'
  URL.revokeObjectURL = () => {}
  mod = await import('../gameStore')
})

const startHotseatPlay = (visibility: 'open' | 'partner' | 'dark') => {
  const layouts = createRandomLayouts(mulberry32(20270301))
  const game = createGame(layouts)
  mod.useJunqi.setState({
    stage: 'play',
    settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility },
    layouts,
    confirmed: { 0: true, 1: true, 2: true, 3: true },
    game,
    timeline: [cloneGame(game)],
    handoff: null,
    pendingPlayHandoff: false,
    paused: false,
    pausedAt: null,
    localModalPausedAt: null,
    modal: 'none',
    replayIndex: null,
    turnStartedAt: Date.now() - 5_000,
    marks: {},
    drawRequester: null,
    drawDeadline: null,
    replayEvents: [],
    systemLogs: [],
    strikes: { 0: 0, 1: 0, 2: 0, 3: 0 },
    perspective: 0,
    gameInstanceId: 'r3c-test-instance',
  })
  return game
}

const startReplayEnd = () => {
  const layouts = createRandomLayouts(mulberry32(20270303))
  const game = createGame(layouts)
  const frame = cloneGame(game)
  frame.winner = 0
  const timeline = Array.from({ length: 4 }, (_, index) => {
    const next = cloneGame(frame)
    next.moveCount = index
    return next
  })
  mod.useJunqi.setState({
    stage: 'end',
    settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'dark' },
    game: timeline[timeline.length - 1],
    timeline,
    replayIndex: 0,
    replayForward: false,
    replayOrigin: 'live',
    autoPlay: false,
    modal: 'none',
    handoff: null,
    pendingPlayHandoff: false,
    paused: false,
    localModalPausedAt: null,
    marks: {},
    comments: {},
    replayEvents: [],
    systemLogs: [],
    toast: null,
  })
}

beforeEach(() => {
  localStore.clear()
  mod.useJunqi.setState({
    stage: 'setup',
    settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'open' },
    game: null,
    timeline: [],
    handoff: null,
    pendingPlayHandoff: false,
    paused: false,
    pausedAt: null,
    localModalPausedAt: null,
    modal: 'none',
    replayIndex: null,
    autoPlay: false,
    drawRequester: null,
    drawDeadline: null,
    marks: {},
    toast: null,
  })
})

describe('R3C-02 切换非明暗度设置不生成交接幕布', () => {
  it('热座暗棋设置弹窗内切换主题不生成 handoff', () => {
    startHotseatPlay('dark')
    mod.useJunqi.getState().openModal('settings')
    mod.useJunqi.getState().setSettings({ theme: 'inkLegion' })
    const state = mod.useJunqi.getState()
    expect(state.modal).toBe('settings')
    expect(state.handoff).toBeNull()
    expect(state.pendingPlayHandoff).toBe(false)
  })

  it('热座双明切换单双字等非明暗度设置不生成 handoff', () => {
    startHotseatPlay('partner')
    mod.useJunqi.getState().setSettings({ wordMode: 'one' })
    const state = mod.useJunqi.getState()
    expect(state.modal).toBe('none')
    expect(state.handoff).toBeNull()
  })
})

describe('R3C-03 设置弹窗内切换明暗度延后到关闭弹窗再生成交接', () => {
  it('设置弹窗内切暗棋时 modal 与 handoff 不同时非空，关弹窗后生成 handoff', () => {
    let now = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const game = startHotseatPlay('open')
      mod.useJunqi.getState().openModal('settings')
      now += 10_000
      mod.useJunqi.getState().setSettings({ visibility: 'dark' })
      const during = mod.useJunqi.getState()
      expect(during.modal).toBe('settings')
      expect(during.handoff).toBeNull()
      expect(during.pendingPlayHandoff).toBe(true)
      expect(during.modal !== 'none' && during.handoff !== null).toBe(false)

      now += 5_000
      mod.useJunqi.getState().closeModal()
      const after = mod.useJunqi.getState()
      expect(after.modal).toBe('none')
      expect(after.pendingPlayHandoff).toBe(false)
      expect(after.handoff).not.toBeNull()
      expect(after.handoff?.seat).toBe(game.turn)
      expect(after.handoff?.kind).toBe('play')
      // 弹窗停留的 15 秒不计入回合已消耗时间，沿用弹窗打开前已消耗的 5 秒
      expect(after.handoff?.resumeElapsedMs).toBe(5_000)
    } finally {
      spy.mockRestore()
    }
  })

  it('设置弹窗内切暗再切回全明后关弹窗不生成 handoff', () => {
    startHotseatPlay('open')
    mod.useJunqi.getState().openModal('settings')
    mod.useJunqi.getState().setSettings({ visibility: 'dark' })
    mod.useJunqi.getState().setSettings({ visibility: 'open' })
    expect(mod.useJunqi.getState().pendingPlayHandoff).toBe(false)
    mod.useJunqi.getState().closeModal()
    const after = mod.useJunqi.getState()
    expect(after.modal).toBe('none')
    expect(after.handoff).toBeNull()
  })
})

describe('R3C-04 求和弹窗期间标记操作冻结', () => {
  it('modal=draw 时 setPieceMark 不修改 marks，关闭弹窗后恢复', () => {
    const game = startHotseatPlay('dark')
    const piece = Object.values(game.board).find((item) => item !== null)!
    mod.useJunqi.getState().requestDraw()
    expect(mod.useJunqi.getState().modal).toBe('draw')

    mod.useJunqi.getState().setPieceMark(piece.id, 'alert')
    expect(mod.useJunqi.getState().marks[piece.id]).toBeUndefined()

    mod.useJunqi.setState({ modal: 'none' })
    mod.useJunqi.getState().setPieceMark(piece.id, 'alert')
    expect(mod.useJunqi.getState().marks[piece.id]).toBe('alert')
  })
})

describe('R3C-05 弹窗期间复盘步进与自动播放冻结', () => {
  it('modal=settings 时 setReplayIndex 不推进，关闭弹窗后恢复', () => {
    startReplayEnd()
    mod.useJunqi.getState().openModal('settings')
    mod.useJunqi.getState().setReplayIndex(1, { keepAutoPlay: true })
    expect(mod.useJunqi.getState().replayIndex).toBe(0)

    mod.useJunqi.getState().closeModal()
    mod.useJunqi.getState().setReplayIndex(1, { keepAutoPlay: true })
    expect(mod.useJunqi.getState().replayIndex).toBe(1)
  })

  it('modal=help 时 toggleAutoPlay 与 setAutoPlay 不启动自动播放', () => {
    startReplayEnd()
    mod.useJunqi.getState().openModal('help')
    mod.useJunqi.setState({ replayIndex: 0, autoPlay: false })
    mod.useJunqi.getState().toggleAutoPlay()
    expect(mod.useJunqi.getState().autoPlay).toBe(false)
    mod.useJunqi.getState().setAutoPlay(true)
    expect(mod.useJunqi.getState().autoPlay).toBe(false)

    mod.useJunqi.getState().closeModal()
    mod.useJunqi.getState().toggleAutoPlay()
    expect(mod.useJunqi.getState().autoPlay).toBe(true)
  })
})
