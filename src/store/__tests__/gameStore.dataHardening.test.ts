import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { campNodeIds, hqNodeIds, nodesById } from '../../game/board'
import { cloneGame, createGame } from '../../game/engine'
import { MAX_REPLAY_EVENTS } from '../../game/replayAnalysis'
import { createRandomLayouts, mulberry32, validateLayout } from '../../game/setup'
import type { GameState } from '../../game/types'
import { AUTOSAVE_KEY } from '../../lib/autosave'
import {
  ARCHIVE_BYTE_BUDGET,
  REPLAY_ARCHIVE_KEY,
  saveReplayArchive,
  type ArchivedReplay,
} from '../../lib/replayArchive'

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

// 深嵌套 JSON 文本：JSON.stringify 对该深度对象会爆栈，必须以文本形式注入
const deepArrayJson = (depth: number): string => {
  let text = '"leaf"'
  for (let index = 0; index < depth; index += 1) text = `[${text}]`
  return text
}

let localStore: Storage
let setTimeoutCalls: Array<() => void>
let mod: typeof import('../gameStore')

beforeAll(async () => {
  localStore = createMemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { value: localStore, configurable: true })
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: createMemoryStorage(),
    configurable: true,
  })
  const noop = () => {}
  setTimeoutCalls = []
  Object.defineProperty(globalThis, 'window', {
    value: {
      addEventListener: noop,
      removeEventListener: noop,
      setTimeout: (callback: () => void) => {
        setTimeoutCalls.push(callback)
        return 0
      },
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
  if (!URL.createObjectURL) URL.createObjectURL = () => 'blob:test'
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {}
  mod = await import('../gameStore')
})

const layoutsFixture = () => createRandomLayouts(mulberry32(20270102))

const baseGame = () => {
  const layouts = layoutsFixture()
  return createGame(layouts)
}

const replayFile = (timeline: GameState[], events: unknown[], name = 'sample') =>
  new File(
    [
      JSON.stringify({
        version: 1,
        kind: 'replay',
        name,
        players: ['甲', '乙', '丙', '丁'],
        timeline,
        events,
      }),
    ],
    `${name}.json`,
    { type: 'application/json' },
  )

const endTimeline = (frameCount = 2): GameState[] => {
  const game = baseGame()
  const first = cloneGame(game)
  first.winner = null
  const last = cloneGame(game)
  last.winner = 0
  if (frameCount <= 2) return [first, last]
  return [first, ...Array.from({ length: frameCount - 2 }, () => cloneGame(first)), last]
}

const captureExports = () => {
  const blobs: Blob[] = []
  const originalCreate = URL.createObjectURL
  URL.createObjectURL = (blob: Blob) => {
    blobs.push(blob)
    return 'blob:test'
  }
  return {
    blobs,
    restore: () => {
      URL.createObjectURL = originalCreate
    },
  }
}

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', { value: localStore, configurable: true })
  localStore.clear()
  setTimeoutCalls = []
  mod.useJunqi.setState({
    stage: 'setup',
    settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'open' },
    game: null,
    timeline: [],
    replayIndex: null,
    replayForward: false,
    replayArchive: [],
    currentReplayId: null,
    replayPlayerNames: null,
    importedReplayName: null,
    comments: {},
    toast: null,
    modal: 'none',
    savedLayouts: [],
  })
})

describe('data#2 复盘导入深嵌套未知字段被清洗', () => {
  it('导入成功且时间线被白名单重建，导出与收录不再抛 RangeError', async () => {
    const payloadText = JSON.stringify({
      version: 1,
      kind: 'replay',
      name: '深嵌套复盘',
      players: ['甲', '乙', '丙', '丁'],
      timeline: endTimeline(2),
      events: [],
    })
    const polluted = payloadText.replace('"timeline":[{', `"timeline":[{"zz":${deepArrayJson(10_000)},`)
    const file = new File([polluted], 'deep-replay.json', { type: 'application/json' })
    await mod.useJunqi.getState().importFile(file, 'replay')

    const state = mod.useJunqi.getState()
    expect(state.toast).toBe('复盘调入成功')
    expect(state.stage).toBe('end')
    expect(state.timeline).toHaveLength(2)
    expect((state.timeline[0] as unknown as Record<string, unknown>).zz).toBeUndefined()

    const capture = captureExports()
    try {
      expect(() => mod.useJunqi.getState().exportReplay()).not.toThrow()
      expect(mod.useJunqi.getState().toast).toBe('复盘已导出')
      const exportedText = await capture.blobs[0].text()
      expect(exportedText).not.toContain('"zz"')
    } finally {
      capture.restore()
    }

    expect(() => mod.useJunqi.getState().saveCurrentReplayToLibrary()).not.toThrow()
    const after = mod.useJunqi.getState()
    expect(after.toast).toBe('已收录到最近对局')
    expect(after.currentReplayId).not.toBeNull()
    expect(after.replayArchive).toHaveLength(1)
  })
})

describe('data#5 lastMove.path 定时器风暴防护', () => {
  it('超长 path（100002 个节点）的复盘直接被导入校验拒绝', async () => {
    const game = baseGame()
    const first = cloneGame(game)
    first.winner = null
    const last = cloneGame(game)
    last.winner = 0
    last.lastMove = {
      from: 'h0-0-0',
      to: 'h0-0-0',
      path: Array.from({ length: 100_002 }, () => 'h0-0-0'),
    }
    last.record = {
      index: 1,
      seat: 0,
      from: 'h0-0-0',
      to: 'h0-0-0',
      pieceType: 'engineer',
      pieceId: 'p1',
      capturedType: null,
      capturedOwner: null,
      outcome: 'move',
      commanderDown: false,
    }
    await mod.useJunqi.getState().importFile(replayFile([first, last], []), 'replay')
    const state = mod.useJunqi.getState()
    expect(state.toast).toBe('复盘文件格式不正确')
    expect(state.stage).toBe('setup')
    expect(state.timeline).toEqual([])
  })

  it('合法长度 path（129 节点）可导入，步进回放定时器数量被限制在棋盘节点数内', async () => {
    const game = baseGame()
    const first = cloneGame(game)
    first.winner = null
    const last = cloneGame(game)
    last.winner = 0
    last.lastMove = {
      from: 'h0-0-0',
      to: 'h0-0-1',
      path: Array.from({ length: Object.keys(nodesById).length }, () => 'h0-0-0'),
    }
    last.record = {
      index: 1,
      seat: 0,
      from: 'h0-0-0',
      to: 'h0-0-1',
      pieceType: 'engineer',
      pieceId: 'p1',
      capturedType: null,
      capturedOwner: null,
      outcome: 'move',
      commanderDown: false,
    }
    await mod.useJunqi.getState().importFile(replayFile([first, last], []), 'replay')
    expect(mod.useJunqi.getState().toast).toBe('复盘调入成功')
    setTimeoutCalls = []
    mod.useJunqi.getState().setReplayIndex(1)
    expect(setTimeoutCalls.length).toBeGreaterThan(0)
    expect(setTimeoutCalls.length).toBeLessThanOrEqual(Object.keys(nodesById).length)
  })
})

describe('data#7 混合无效事件按有效数预检', () => {
  it('9999 条有效 + 2 条无效（原始 10001 条）的复盘正常导入', async () => {
    const events: unknown[] = Array.from({ length: MAX_REPLAY_EVENTS - 1 }, (_, index) => ({
      id: index + 1,
      step: 0,
      text: `evt-${index + 1}`,
    }))
    events.push(null)
    events.push({ id: -1, step: 0, text: '   ' })
    expect(events).toHaveLength(MAX_REPLAY_EVENTS + 1)
    await mod.useJunqi.getState().importFile(replayFile(endTimeline(2), events), 'replay')
    const state = mod.useJunqi.getState()
    expect(state.toast).toBe('复盘调入成功')
    expect(state.replayEvents).toHaveLength(MAX_REPLAY_EVENTS - 1)
  })
})

describe('data#8 超预算复盘收录给出真实原因', () => {
  it('超过归档预算的复盘收录被拒时提示体积超限，而不是「本局已在最近对局中」', async () => {
    // 整盘快照每帧约 6.3KB：700 帧 ≈ 4.4MB，低于 8MB 导入上限、超过 3.25MiB 归档预算
    const frames = endTimeline(700)
    const file = replayFile(frames, [], '超大复盘')
    expect(file.size).toBeGreaterThan(ARCHIVE_BYTE_BUDGET)
    expect(file.size).toBeLessThan(8 * 1024 * 1024)
    await mod.useJunqi.getState().importFile(file, 'replay')
    expect(mod.useJunqi.getState().timeline).toHaveLength(700)

    mod.useJunqi.getState().saveCurrentReplayToLibrary()
    const state = mod.useJunqi.getState()
    expect(state.toast).toBe('复盘体积超过归档预算，未能收录')
    expect(state.replayArchive).toHaveLength(0)
    expect(state.currentReplayId).toBeNull()
  })
})

describe('data#4 非法布阵不能保存到布局库', () => {
  const invalidLayouts = () => {
    const layouts = layoutsFixture()
    const layout = { ...layouts[0] }
    const flagNode = Object.entries(layout).find(([, type]) => type === 'flag')?.[0]
    expect(flagNode).toBeTruthy()
    const otherNode = Object.keys(layout).find(
      (id) => id !== flagNode && !hqNodeIds.includes(id) && !campNodeIds.includes(id),
    )
    expect(otherNode).toBeTruthy()
    // 与缺陷探针一致：交换军旗与最前排棋子，保持棋子数量不变，只产生军旗位置错误
    const otherType = layout[otherNode as string]
    layout[flagNode as string] = otherType
    layout[otherNode as string] = 'flag'
    const messages = validateLayout(0, layout).map((error) => error.message)
    expect(messages.length).toBeGreaterThan(0)
    return { layouts, layout, messages }
  }

  it('saveLayoutToLibrary 拒绝硬性校验错误并提示，不写入布局库', () => {
    const { layouts, layout, messages } = invalidLayouts()
    mod.useJunqi.setState({
      stage: 'setup',
      setupSeat: 0,
      layouts: { ...layouts, 0: layout },
    })
    mod.useJunqi.getState().saveLayoutToLibrary('非法布阵样本')
    const state = mod.useJunqi.getState()
    // 提示必须是 validateLayout 的具体错误之一（如「军旗必须放在大本营」），而不是保存成功
    expect(messages).toContain(state.toast)
    expect(state.toast).not.toBe('布阵已保存到布局库')
    expect(state.savedLayouts).toHaveLength(0)
    expect(localStore.getItem('junqi.layouts.v1')).toBeNull()
  })

  it('saveLayoutToFile 同样先校验：非法布阵不导出也不入库', () => {
    const { layouts, layout, messages } = invalidLayouts()
    mod.useJunqi.setState({
      stage: 'setup',
      setupSeat: 0,
      layouts: { ...layouts, 0: layout },
    })
    const capture = captureExports()
    try {
      mod.useJunqi.getState().saveLayoutToFile(0)
      expect(capture.blobs).toHaveLength(0)
    } finally {
      capture.restore()
    }
    const state = mod.useJunqi.getState()
    expect(messages).toContain(state.toast)
    expect(state.toast).not.toBe('布局已导出并存入布局库')
    expect(localStore.getItem('junqi.layouts.v1')).toBeNull()
  })
})

describe('perf#2 终局先清理自动存档再写归档（配额模拟）', () => {
  it('配额紧张时终局归档仍可靠落盘，同局自动存档被清理', () => {
    const QUOTA_CHARS = 5_177_344 // Chromium 1260 实测单 origin localStorage 配额
    const map = new Map<string, string>()
    const used = () => [...map.values()].reduce((sum, value) => sum + value.length, 0)
    const quotaStorage: Storage = {
      get length() {
        return map.size
      },
      clear: () => map.clear(),
      getItem: (key) => map.get(key) ?? null,
      key: (index) => [...map.keys()][index] ?? null,
      removeItem: (key) => {
        map.delete(key)
      },
      setItem: (key, value) => {
        const others = used() - (map.get(key)?.length ?? 0)
        if (others + value.length > QUOTA_CHARS) {
          throw new DOMException('quota exceeded', 'QuotaExceededError')
        }
        map.set(key, value)
      },
    }
    Object.defineProperty(globalThis, 'localStorage', { value: quotaStorage, configurable: true })

    // 先进入对局：让对局期间的真实自动存档落盘（体积较小）
    const game = baseGame()
    mod.useJunqi.setState({
      stage: 'play',
      game,
      timeline: [cloneGame(game)],
      replayOrigin: null,
      gameInstanceId: 'inst-quota',
      replayEvents: [],
      comments: {},
      perspective: 0,
    })
    const autosaveLen = quotaStorage.getItem(AUTOSAVE_KEY)?.length ?? 0
    expect(autosaveLen).toBeGreaterThan(0)
    // 用无关数据把剩余配额恰好占满：此时「自动存档 + 归档」必然超出真实配额
    quotaStorage.setItem('junqi.junk', 'x'.repeat(QUOTA_CHARS - autosaveLen))

    // 控制组：配额被占满时直接写归档失败，证明配额模型有效（修复前终局归档正是这样失败）
    const tinyEntry = {
      id: 'r-tiny',
      name: 'tiny',
      createdAt: 1,
      mode: 'hotseat',
      playerNames: ['', '', '', ''],
      moveCount: 0,
      winner: null,
      favorite: false,
      rulesVersion: 10,
      timeline: [],
      events: [],
      comments: {},
      perspective: 0,
    } as unknown as ArchivedReplay
    expect(saveReplayArchive([tinyEntry])).toBe(false)

    // 修复后：终局订阅先清理同局自动存档释放配额，再写归档
    const ended = cloneGame(game)
    ended.winner = 0
    mod.useJunqi.setState({ stage: 'end', game: ended })

    const state = mod.useJunqi.getState()
    expect(state.replayArchive).toHaveLength(1)
    expect(state.currentReplayId).not.toBeNull()
    expect(quotaStorage.getItem(REPLAY_ARCHIVE_KEY)).not.toBeNull()
    expect(quotaStorage.getItem(AUTOSAVE_KEY)).toBeNull()
  })
})

describe('data#1 损坏的共享自动存档不再阻断 gameStore 模块初始化', () => {
  it('深嵌套未知字段的自动存档存在时模块加载不抛异常，应用正常进入布阵', async () => {
    const { saveAutosave } = await import('../../lib/autosave')
    const layouts = layoutsFixture()
    const game = createGame(layouts)
    expect(
      saveAutosave({
        mode: 'ai',
        battleSettings: {
          mode: 'ai',
          visibility: 'dark',
          wordMode: 'two',
          autoRotate: true,
          aiDifficulty: 'mcts',
          aiTimeBudgetMs: 1600,
        },
        game,
        timeline: [cloneGame(game)],
        layouts,
        marks: {},
        replayEvents: [],
        systemLogs: [],
        strikes: { 0: 0, 1: 0, 2: 0, 3: 0 },
        perspective: 0,
        handoff: null,
        paused: false,
        turnRemainingMs: 22_500,
      }),
    ).toBe(true)
    const rawText = localStore.getItem(AUTOSAVE_KEY) ?? ''
    localStore.setItem(AUTOSAVE_KEY, rawText.replace('"game":{', `"game":{"zz":${deepArrayJson(10_000)},`))

    vi.resetModules()
    const fresh = await import('../gameStore')
    expect(fresh.useJunqi.getState().stage).toBe('setup')
    expect(fresh.useJunqi.getState().game).toBeNull()
  })
})
