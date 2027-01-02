import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cloneGame, createGame } from '../../game/engine'
import { MAX_REPLAY_EVENTS } from '../../game/replayAnalysis'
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
  if (!URL.createObjectURL) URL.createObjectURL = () => 'blob:test'
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {}
  mod = await import('../gameStore')
})

beforeEach(() => {
  localStore.clear()
  mod.useJunqi.setState({
    stage: 'setup',
    settings: { ...mod.useJunqi.getState().settings, mode: 'hotseat', visibility: 'open' },
    game: null,
    timeline: [],
    replayArchive: [],
    currentReplayId: null,
    replayPlayerNames: null,
    importedReplayName: null,
    comments: {},
    toast: null,
    modal: 'none',
  })
})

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

describe('R6B-07 旧版压缩玩家名复盘导入迁移', () => {
  it('双人局压缩玩家名按首帧参赛座位映射到 0/2 号位，再导出保持四座位对齐', async () => {
    const layouts = createRandomLayouts(mulberry32(20270601))
    layouts[1] = {}
    layouts[3] = {}
    const game = createGame(layouts, { 0: 0, 1: 0, 2: 1, 3: 0 })
    game.eliminated[1] = true
    game.eliminated[3] = true
    if (game.eliminated[game.turn]) game.turn = 0
    expect(game.participants).toBeUndefined()
    const first = cloneGame(game)
    first.winner = null
    const last = cloneGame(game)
    last.winner = 1

    const exported = {
      version: 1,
      kind: 'replay',
      name: '旧版双人局',
      favorite: false,
      comments: {},
      perspective: 0,
      players: ['甲', '乙'],
      timeline: [first, last],
      events: [],
    }
    const file = new File([JSON.stringify(exported)], 'legacy-duel.json', {
      type: 'application/json',
    })
    await mod.useJunqi.getState().importFile(file, 'replay')
    const imported = mod.useJunqi.getState()
    const capture = captureExports()
    let reExported: Record<string, unknown>
    try {
      mod.useJunqi.getState().exportReplay()
      reExported = JSON.parse(await capture.blobs[0].text()) as Record<string, unknown>
    } finally {
      capture.restore()
    }
    expect({
      replayPlayerNames: imported.replayPlayerNames,
      exportedPlayers: reExported.players,
    }).toEqual({
      replayPlayerNames: ['甲', '', '乙', ''],
      exportedPlayers: ['甲', '', '乙', ''],
    })
  })
})

describe('复盘导入事件数量上限', () => {
  it('事件超过 MAX_REPLAY_EVENTS 的复盘被拒绝并提示，不写入 live state', async () => {
    const layouts = createRandomLayouts(mulberry32(20270102))
    const game = createGame(layouts)
    const first = cloneGame(game)
    first.winner = null
    const last = cloneGame(game)
    last.winner = 0
    const events = Array.from({ length: MAX_REPLAY_EVENTS + 1 }, (_, index) => ({
      id: index + 1,
      step: 0,
      text: `x${index + 1}`,
    }))
    const file = new File(
      [
        JSON.stringify({
          version: 1,
          kind: 'replay',
          name: '超限事件复盘',
          players: ['甲', '乙', '丙', '丁'],
          timeline: [first, last],
          events,
        }),
      ],
      'too-many-events.json',
      { type: 'application/json' },
    )
    await mod.useJunqi.getState().importFile(file, 'replay')
    const state = mod.useJunqi.getState()
    expect(state.toast).toBe(`复盘事件数量过多（最多 ${MAX_REPLAY_EVENTS} 条），未能导入`)
    expect(state.stage).toBe('setup')
    expect(state.timeline).toEqual([])
    expect(state.replayEvents).toEqual([])
  })

  it('100000 条事件被拒绝并提示，保留既有 live state 与归档候选', async () => {
    await assertOversizedReplayImport(100_000)
  })
})

const assertOversizedReplayImport = async (eventCount: number) => {
  const layouts = createRandomLayouts(mulberry32(20270102))
  const game = createGame(layouts)
  const first = cloneGame(game)
  first.winner = null
  const last = cloneGame(game)
  last.winner = 0
  const existingTimeline = [cloneGame(game)]
  const existingEvents = [{ id: 41, step: 0, text: 'existing event' }]
  const archiveCandidate = {
    id: 'existing-archive',
    name: 'existing archive',
    events: [{ id: 42, step: 0, text: 'archived event' }],
  }
  mod.useJunqi.setState({
    game,
    stage: 'setup',
    timeline: existingTimeline,
    replayEvents: existingEvents,
    replayArchive: [archiveCandidate as never],
    currentReplayId: 'existing-archive',
    replayPlayerNames: ['甲', '乙', '丙', '丁'],
    importedReplayName: 'existing replay',
    toast: 'previous toast',
  })
  const before = mod.useJunqi.getState()
  const previous = {
    game: before.game,
    stage: before.stage,
    timeline: before.timeline,
    replayEvents: before.replayEvents,
    replayArchive: before.replayArchive,
    currentReplayId: before.currentReplayId,
    replayPlayerNames: before.replayPlayerNames,
    importedReplayName: before.importedReplayName,
  }
  const events = Array.from({ length: eventCount }, (_, index) => ({
    id: index + 1,
    step: 0,
    text: `event-${index + 1}`,
  }))
  const file = new File(
    [JSON.stringify({
      version: 1,
      kind: 'replay',
      name: 'oversized event replay',
      players: ['甲', '乙', '丙', '丁'],
      timeline: [first, last],
      events,
    })],
    `too-many-events-${eventCount}.json`,
    { type: 'application/json' },
  )
  await mod.useJunqi.getState().importFile(file, 'replay')
  const after = mod.useJunqi.getState()
  expect(after.toast).toBe(`复盘事件数量过多（最多 ${MAX_REPLAY_EVENTS} 条），未能导入`)
  expect({
    game: after.game,
    stage: after.stage,
    timeline: after.timeline,
    replayEvents: after.replayEvents,
    replayArchive: after.replayArchive,
    currentReplayId: after.currentReplayId,
    replayPlayerNames: after.replayPlayerNames,
    importedReplayName: after.importedReplayName,
  }).toEqual(previous)
}
