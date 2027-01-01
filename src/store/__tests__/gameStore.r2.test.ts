import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloneGame, createGame } from '../../game/engine'
import { getAllLegalMoves } from '../../game/moves'
import { createRandomLayout, createRandomLayouts, mulberry32, toRelativeLayout } from '../../game/setup'
import { AUTOSAVE_KEY, LOCAL_TURN_MS, loadAutosave } from '../../lib/autosave'
import { LAYOUT_LIBRARY_LIMIT, createSavedLayoutEntry, type SavedLayout } from '../../lib/layoutLibrary'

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

type Listener = () => void

let localStore: Storage
let sessionStore: Storage
let windowListeners: Map<string, Listener[]>
let documentListeners: Map<string, Listener[]>
let fakeDocument: {
  readyState: string
  visibilityState: string
  addEventListener: (type: string, listener: Listener) => void
  createElement: () => { click: () => void; href: string; download: string }
}
let exportedBlob: Blob | null = null
let mod: typeof import('../gameStore')

const register = (map: Map<string, Listener[]>) => (type: string, listener: Listener) => {
  const list = map.get(type) ?? []
  list.push(listener)
  map.set(type, list)
}

const fire = (map: Map<string, Listener[]>, type: string) => {
  for (const listener of map.get(type) ?? []) listener()
}

const startLocalPlay = () => {
  const layouts = createRandomLayouts(mulberry32(20270101))
  const game = createGame(layouts)
  mod.useJunqi.setState({
    stage: 'play',
    settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'dark' },
    layouts,
    confirmed: { 0: true, 1: true, 2: true, 3: true },
    game,
    timeline: [cloneGame(game)],
    handoff: null,
    paused: false,
    pausedAt: null,
    localModalPausedAt: null,
    modal: 'none',
    replayIndex: null,
    turnStartedAt: Date.now() - 5_000,
    marks: {},
    replayEvents: [],
    systemLogs: [],
    strikes: { 0: 0, 1: 0, 2: 0, 3: 0 },
    perspective: 0,
    gameInstanceId: 'store-test-instance',
  })
}

beforeAll(async () => {
  localStore = createMemoryStorage()
  sessionStore = createMemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', {
    value: localStore,
    configurable: true,
  })
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: sessionStore,
    configurable: true,
  })
  windowListeners = new Map()
  documentListeners = new Map()
  Object.defineProperty(globalThis, 'window', {
    value: {
      addEventListener: register(windowListeners),
      setTimeout: () => 0,
      clearTimeout: () => {},
      location: { reload: () => {} },
    },
    configurable: true,
  })
  fakeDocument = {
    readyState: 'complete',
    visibilityState: 'visible',
    addEventListener: register(documentListeners),
    createElement: () => ({ click: () => {}, href: '', download: '' }),
  }
  Object.defineProperty(globalThis, 'document', {
    value: fakeDocument,
    configurable: true,
  })
  URL.createObjectURL = (blob: Blob) => {
    exportedBlob = blob
    return 'blob:test'
  }
  URL.revokeObjectURL = () => {}
  mod = await import('../gameStore')
})

beforeEach(() => {
  localStore.clear()
  sessionStore.clear()
  exportedBlob = null
  fakeDocument.visibilityState = 'visible'
  mod.useJunqi.setState({
    stage: 'setup',
    settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'open' },
    game: null,
    timeline: [],
    handoff: null,
    paused: false,
    pausedAt: null,
    localModalPausedAt: null,
    modal: 'none',
    replayIndex: null,
    replayOrigin: null,
    resumeCandidate: null,
    resumeShared: null,
    toast: null,
  })
})

describe('本地自动存档页面隐藏检查点（R2B-04）', () => {
  it('pagehide 与 visibilitychange(hidden) 立即写入当前剩余时间，visible 不写', () => {
    startLocalPlay()
    localStore.removeItem(AUTOSAVE_KEY)

    fakeDocument.visibilityState = 'visible'
    fire(documentListeners, 'visibilitychange')
    expect(localStore.getItem(AUTOSAVE_KEY)).toBeNull()

    fakeDocument.visibilityState = 'hidden'
    fire(documentListeners, 'visibilitychange')
    const fromHidden = JSON.parse(localStore.getItem(AUTOSAVE_KEY) ?? 'null')
    expect(fromHidden).not.toBeNull()
    expect(fromHidden.clockFrozen).toBeUndefined()
    expect(fromHidden.turnRemainingMs).toBeGreaterThan(20_000)
    expect(fromHidden.turnRemainingMs).toBeLessThanOrEqual(LOCAL_TURN_MS)

    localStore.removeItem(AUTOSAVE_KEY)
    fire(windowListeners, 'pagehide')
    const fromPagehide = JSON.parse(localStore.getItem(AUTOSAVE_KEY) ?? 'null')
    expect(fromPagehide).not.toBeNull()
    expect(fromPagehide.turnRemainingMs).toBeGreaterThan(20_000)
  })

  it('弹窗冻结时检查点写入 clockFrozen 且不扣减弹窗停留时间', () => {
    startLocalPlay()
    const now = Date.now()
    mod.useJunqi.setState({
      turnStartedAt: now - 15_000,
      localModalPausedAt: now - 10_000,
      modal: 'settings',
    })
    localStore.removeItem(AUTOSAVE_KEY)
    fire(windowListeners, 'pagehide')
    const raw = JSON.parse(localStore.getItem(AUTOSAVE_KEY) ?? 'null')
    expect(raw.clockFrozen).toBe(true)
    expect(raw.turnRemainingMs).toBeGreaterThanOrEqual(24_000)
    expect(raw.turnRemainingMs).toBeLessThanOrEqual(26_000)
  })

  it('打开弹窗立即写入带 clockFrozen 的自动存档检查点并冻结剩余时间（R3B-04）', () => {
    let now = Date.now()
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      startLocalPlay()
      const initial = JSON.parse(localStore.getItem(AUTOSAVE_KEY) ?? 'null')
      expect(initial).not.toBeNull()
      expect(initial.clockFrozen).toBeUndefined()

      now += 1_000
      mod.useJunqi.getState().openModal('settings')
      const afterOpen = JSON.parse(localStore.getItem(AUTOSAVE_KEY) ?? 'null')
      expect(afterOpen.clockFrozen).toBe(true)
      expect(afterOpen.turnRemainingMs).toBeGreaterThanOrEqual(23_500)
      expect(afterOpen.turnRemainingMs).toBeLessThanOrEqual(24_500)

      // 模拟异常退出未触发 pagehide：后读档仍保持弹窗冻结时的剩余时间
      now += 20_000
      const loaded = loadAutosave()
      expect(loaded).not.toBeNull()
      expect(loaded!.turnRemainingMs).toBeGreaterThanOrEqual(23_500)
      expect(loaded!.turnRemainingMs).toBeLessThanOrEqual(LOCAL_TURN_MS)
    } finally {
      spy.mockRestore()
    }
  })

  it('online 模式与非 play 阶段检查点不写自动存档', () => {
    startLocalPlay()
    mod.useJunqi.setState({
      settings: { ...mod.useJunqi.getState().settings, mode: 'online' },
    })
    localStore.removeItem(AUTOSAVE_KEY)
    fire(windowListeners, 'pagehide')
    expect(localStore.getItem(AUTOSAVE_KEY)).toBeNull()

    mod.useJunqi.setState({
      settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat' },
      stage: 'setup',
      game: null,
    })
    localStore.removeItem(AUTOSAVE_KEY)
    fire(windowListeners, 'pagehide')
    expect(localStore.getItem(AUTOSAVE_KEY)).toBeNull()
  })
})

describe('布局库写回裁剪（R2B-05）', () => {
  it('renameSavedLayout 对超限布局库写回后裁剪为 30 条', () => {
    const cells = toRelativeLayout(0, createRandomLayout(0))
    const overLimit: SavedLayout[] = Array.from(
      { length: LAYOUT_LIBRARY_LIMIT + 1 },
      (_, index) => ({
        id: `l${index}`,
        name: `布局${index}`,
        seat: 0,
        createdAt: index + 1,
        updatedAt: index + 1,
        lastUsedAt: 0,
        cells,
      }),
    )
    localStore.setItem('junqi.layouts.v1', JSON.stringify(overLimit))
    mod.useJunqi.getState().renameSavedLayout('l0', '新名字')
    const stored = JSON.parse(localStore.getItem('junqi.layouts.v1') ?? '[]') as SavedLayout[]
    expect(stored).toHaveLength(LAYOUT_LIBRARY_LIMIT)
    expect(stored[0].name).toBe('新名字')
  })

  it('覆盖已被其他标签页删除的布局时不提示覆盖成功（R4B-05）', () => {
    const layout = createRandomLayout(0)
    const entry = createSavedLayoutEntry([], 0, '旧布局', toRelativeLayout(0, layout), 1000)
    localStore.setItem('junqi.layouts.v1', '[]')
    mod.useJunqi.setState({
      stage: 'setup',
      settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'open' },
      setupSeat: 0,
      layouts: {
        0: layout,
        1: createRandomLayout(1),
        2: createRandomLayout(2),
        3: createRandomLayout(3),
      },
      confirmed: { 0: false, 1: false, 2: false, 3: false },
      modal: 'none',
      handoff: null,
      replayIndex: null,
      toast: null,
      savedLayouts: [entry],
    })
    mod.useJunqi.getState().overwriteSavedLayout(entry.id)
    const state = mod.useJunqi.getState()
    expect(state.toast).not.toBe(`已用当前阵型覆盖「${entry.name}」`)
    expect(localStore.getItem('junqi.layouts.v1')).toBe('[]')
  })
})

describe('单帧导入复盘自动播放拦截（R2C-01）', () => {
  it('单帧时间线 replayIndex=0 时 toggleAutoPlay 不进入播放态并提示', () => {
    const layouts = createRandomLayouts(mulberry32(20270103))
    const frame = createGame(layouts)
    mod.useJunqi.setState({
      stage: 'end',
      settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'open' },
      game: frame,
      timeline: [cloneGame(frame)],
      replayIndex: 0,
      autoPlay: false,
      toast: null,
      modal: 'none',
    })
    mod.useJunqi.getState().toggleAutoPlay()
    const state = mod.useJunqi.getState()
    expect(state.autoPlay).toBe(false)
    expect(state.replayIndex).toBe(0)
    expect(state.toast).toBe('暂无可复盘的走子记录')
  })

  it('单帧时间线 replayIndex=null 时同样拦截', () => {
    const layouts = createRandomLayouts(mulberry32(20270104))
    const frame = createGame(layouts)
    mod.useJunqi.setState({
      stage: 'end',
      settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'open' },
      game: frame,
      timeline: [cloneGame(frame)],
      replayIndex: null,
      autoPlay: false,
      toast: null,
      modal: 'none',
    })
    mod.useJunqi.getState().toggleAutoPlay()
    const state = mod.useJunqi.getState()
    expect(state.autoPlay).toBe(false)
    expect(state.replayIndex).toBeNull()
    expect(state.toast).toBe('暂无可复盘的走子记录')
  })
})

describe('弹窗期间棋盘操作冻结（R2C-02）', () => {
  it('modal=draw 时 selectBoardNode 不选中、performMove 不走子，关闭后恢复', () => {
    startLocalPlay()
    const before = mod.useJunqi.getState()
    const game = before.game!
    const move = getAllLegalMoves(game, game.turn)[0]
    expect(move).toBeTruthy()

    mod.useJunqi.setState({ modal: 'draw' })
    mod.useJunqi.getState().selectBoardNode(move.from)
    expect(mod.useJunqi.getState().selected).toBeNull()

    mod.useJunqi.setState({ modal: 'none' })
    mod.useJunqi.getState().selectBoardNode(move.from)
    expect(mod.useJunqi.getState().selected).toBe(move.from)
    expect(mod.useJunqi.getState().legalTargets).toContain(move.to)

    mod.useJunqi.setState({ modal: 'draw' })
    mod.useJunqi.getState().performMove(move.to)
    const blocked = mod.useJunqi.getState()
    expect(blocked.game?.moveCount).toBe(game.moveCount)
    expect(blocked.timeline).toHaveLength(1)
    expect(blocked.selected).toBe(move.from)

    mod.useJunqi.setState({ modal: 'none' })
    mod.useJunqi.getState().performMove(move.to)
    expect(mod.useJunqi.getState().game?.moveCount).toBe(game.moveCount + 1)
    expect(mod.useJunqi.getState().timeline).toHaveLength(2)
  })
})

describe('长复盘导出回导（R2B-06）', () => {
  it('501 帧合法复盘导出后可再次导入', async () => {
    const layouts = createRandomLayouts(mulberry32(20270102))
    const game = createGame(layouts)
    const frame = cloneGame(game)
    frame.winner = 0
    frame.moveCount = 500
    const timeline = Array.from({ length: 501 }, () => cloneGame(frame))
    mod.useJunqi.setState({
      stage: 'end',
      settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'open' },
      game: frame,
      timeline,
      replayEvents: [],
      comments: {},
      currentReplayId: null,
      importedReplayName: '长对局501帧',
      importedReplayFavorite: false,
      perspective: 0,
      modal: 'none',
      replayIndex: null,
    })
    mod.useJunqi.getState().exportReplay()
    expect(exportedBlob).not.toBeNull()
    expect(exportedBlob!.size).toBeLessThanOrEqual(8 * 1024 * 1024)
    const content = await exportedBlob!.text()
    const file = new File([content], 'long-replay-501.json', { type: 'application/json' })
    await mod.useJunqi.getState().importFile(file, 'replay')
    const state = mod.useJunqi.getState()
    expect(state.toast).toBe('复盘调入成功')
    expect(state.stage).toBe('end')
    expect(state.timeline).toHaveLength(501)
  })
})
