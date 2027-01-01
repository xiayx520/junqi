import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloneGame, createGame } from '../../game/engine'
import { createRandomLayouts, mulberry32 } from '../../game/setup'
import {
  createArchivedReplay,
  loadReplayArchive,
  saveReplayArchive,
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
  const layouts = createRandomLayouts(mulberry32(20270403))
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
    settingsModalSnapshot: null,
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
    gameInstanceId: 'r4c-test-instance',
  })
  return game
}

const replayTimeline = () => {
  const layouts = createRandomLayouts(mulberry32(20270404))
  const game = createGame(layouts)
  const frame = cloneGame(game)
  frame.winner = 0
  return Array.from({ length: 4 }, (_, index) => {
    const next = cloneGame(frame)
    next.moveCount = index
    return next
  })
}

const startReplayEnd = (comments: Record<number, string> = {}) => {
  const timeline = replayTimeline()
  mod.useJunqi.setState({
    stage: 'end',
    settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'open' },
    game: timeline[timeline.length - 1],
    timeline,
    replayIndex: 0,
    replayForward: false,
    replayOrigin: 'live',
    autoPlay: false,
    modal: 'none',
    handoff: null,
    pendingPlayHandoff: false,
    settingsModalSnapshot: null,
    paused: false,
    localModalPausedAt: null,
    marks: {},
    comments,
    replayEvents: [],
    systemLogs: [],
    currentReplayId: null,
    toast: null,
  })
  return timeline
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
    settingsModalSnapshot: null,
    paused: false,
    pausedAt: null,
    localModalPausedAt: null,
    modal: 'none',
    replayIndex: null,
    autoPlay: false,
    drawRequester: null,
    drawDeadline: null,
    marks: {},
    comments: {},
    currentReplayId: null,
    toast: null,
  })
})

describe('R4C-02 设置弹窗取消路径恢复暂停状态', () => {
  it('暂停中切暗再切回全明后关闭弹窗，保持暂停与计时快照不变', () => {
    let now = 2_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      startHotseatPlay('open')
      mod.useJunqi.setState({
        paused: true,
        pausedAt: now - 3_000,
        turnStartedAt: now - 6_000,
        localModalPausedAt: null,
      })
      mod.useJunqi.getState().openModal('settings')
      now += 5_000
      mod.useJunqi.getState().setSettings({ visibility: 'dark' })
      now += 5_000
      mod.useJunqi.getState().setSettings({ visibility: 'open' })
      expect(mod.useJunqi.getState().pendingPlayHandoff).toBe(false)

      now += 5_000
      mod.useJunqi.getState().closeModal()
      const after = mod.useJunqi.getState()
      expect(after.modal).toBe('none')
      expect(after.paused).toBe(true)
      expect(after.pausedAt).toBe(2_000_000 - 3_000)
      expect(after.turnStartedAt).toBe(2_000_000 - 6_000)
      expect(after.localModalPausedAt).toBeNull()
      expect(after.handoff).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('暂停中切暗并保留变更，关闭弹窗解除暂停并生成带已消耗时间的交接', () => {
    let now = 3_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      startHotseatPlay('open')
      mod.useJunqi.setState({
        paused: true,
        pausedAt: now - 3_000,
        turnStartedAt: now - 6_000,
        localModalPausedAt: null,
      })
      mod.useJunqi.getState().openModal('settings')
      now += 5_000
      mod.useJunqi.getState().setSettings({ visibility: 'dark' })
      expect(mod.useJunqi.getState().pendingPlayHandoff).toBe(true)

      now += 5_000
      mod.useJunqi.getState().closeModal()
      const after = mod.useJunqi.getState()
      expect(after.paused).toBe(false)
      expect(after.pausedAt).toBeNull()
      expect(after.handoff).not.toBeNull()
      expect(after.handoff?.resumeElapsedMs).toBe(3_000)
      expect(after.localModalPausedAt).toBeNull()
      expect(after.turnStartedAt).toBe(3_000_000 + 10_000 - 3_000)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('R4C-03 评论受控输入保留空格，导出 / 归档按 trim 口径过滤纯空格', () => {
  it('模拟 ChatPanel textarea 受控逐字输入 "hello world" 保留单词空格', () => {
    startReplayEnd()
    let value = ''
    for (const ch of 'hello world') {
      value = value + ch
      mod.useJunqi.getState().addComment(0, value)
      value = mod.useJunqi.getState().comments[0] ?? ''
    }
    expect(mod.useJunqi.getState().comments[0]).toBe('hello world')
  })

  it('纯空格评论保留编辑态输入，但归档落盘不写入纯空格条目', () => {
    const timeline = replayTimeline()
    const entry = createArchivedReplay({
      createdAt: 1_000,
      mode: 'hotseat',
      playerNames: ['玩家1', '玩家2', '玩家3', '玩家4'],
      moveCount: 3,
      winner: 0,
      favorite: false,
      rulesVersion: 1,
      timeline,
      events: [],
      comments: { 0: '旧评论' },
      perspective: 0,
    })
    saveReplayArchive([entry])
    startReplayEnd({ 0: '旧评论' })
    mod.useJunqi.setState({
      replayIndex: 0,
      currentReplayId: entry.id,
      replayArchive: [entry],
    })
    mod.useJunqi.getState().addComment(0, '   ')
    expect(mod.useJunqi.getState().comments[0]).toBe('   ')
    expect(loadReplayArchive()[0].comments).toEqual({})
  })

  it('导出复盘时去除首尾空白且不包含纯空格评论条目', async () => {
    startReplayEnd({ 0: '   ', 1: ' 保留空格评论 ' })
    const blobs: Blob[] = []
    const originalCreate = URL.createObjectURL
    URL.createObjectURL = (blob: Blob) => {
      blobs.push(blob)
      return 'blob:test'
    }
    try {
      mod.useJunqi.getState().exportReplay()
    } finally {
      URL.createObjectURL = originalCreate
    }
    expect(blobs).toHaveLength(1)
    const data = JSON.parse(await blobs[0].text())
    expect(data.comments).toEqual({ 1: '保留空格评论' })
  })
})
