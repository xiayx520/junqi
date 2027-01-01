import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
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
