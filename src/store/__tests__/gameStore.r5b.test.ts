import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cloneGame, createGame } from '../../game/engine'
import { createRandomLayouts, mulberry32 } from '../../game/setup'
import { createArchivedReplay, saveReplayArchive } from '../../lib/replayArchive'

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

describe('R5B-01 复盘导入按座位保留空位', () => {
  it('双人局导出 → 导入 → 再导出后四座位对齐保持不变', async () => {
    const layouts = createRandomLayouts(mulberry32(20270501))
    const game = createGame(layouts, { 0: 0, 1: 0, 2: 1, 3: 1 })
    const frame = cloneGame(game)
    frame.winner = 1
    const timeline = [cloneGame(frame), frame]
    const entry = createArchivedReplay(
      {
        name: '双人局',
        createdAt: 1_000,
        mode: 'online',
        playerNames: ['甲', '', '乙', ''],
        moveCount: 3,
        winner: 1,
        favorite: false,
        rulesVersion: 1,
        timeline,
        events: [],
        comments: {},
        perspective: 0,
      },
      [],
    )
    saveReplayArchive([entry])
    mod.useJunqi.setState({
      replayArchive: [entry],
      stage: 'end',
      game: frame,
      timeline,
      replayOrigin: 'archive',
      replayIndex: 0,
      currentReplayId: entry.id,
      replayPlayerNames: [...entry.playerNames],
    })

    const first = captureExports()
    let exported: Record<string, unknown>
    try {
      mod.useJunqi.getState().exportReplayById(entry.id)
      exported = JSON.parse(await first.blobs[0].text()) as Record<string, unknown>
    } finally {
      first.restore()
    }
    expect(exported.players).toEqual(['甲', '', '乙', ''])

    const file = new File([JSON.stringify(exported)], 'duel-replay.json', {
      type: 'application/json',
    })
    await mod.useJunqi.getState().importFile(file, 'replay')
    const afterImport = mod.useJunqi.getState()

    const second = captureExports()
    let reExported: Record<string, unknown>
    try {
      mod.useJunqi.getState().exportReplay()
      reExported = JSON.parse(await second.blobs[0].text()) as Record<string, unknown>
    } finally {
      second.restore()
    }
    expect(afterImport.replayPlayerNames).toEqual(['甲', '', '乙', ''])
    expect(reExported.players).toEqual(['甲', '', '乙', ''])
  })
})
