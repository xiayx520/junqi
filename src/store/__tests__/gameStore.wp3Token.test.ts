import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { RULES_VERSION, type Snapshot } from '../../net/protocol'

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
      matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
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
  })
})

const snapshotFor = (you: SeatOrNull, yourToken: string | null): Snapshot => ({
  type: 'snapshot',
  version: RULES_VERSION,
  roomId: 'W3T1',
  you,
  host: 0,
  status: 'setup',
  visibility: 'open',
  seats: [
    { seat: 0, name: '玩家甲', connected: true, confirmed: false, replaying: false },
    { seat: 1, name: '玩家丙', connected: true, confirmed: false, replaying: false },
    null,
    null,
  ],
  spectators: [],
  layouts: { 0: {}, 1: {}, 2: {}, 3: {} },
  confirmed: { 0: false, 1: false, 2: false, 3: false },
  game: null,
  timeline: null,
  duel: false,
  swapRequest: null,
  strikes: { 0: 0, 1: 0, 2: 0, 3: 0 },
  deadline: null,
  drawRequester: null,
  drawVotes: { 0: null, 1: null, 2: null, 3: null },
  drawDeadline: null,
  restartVotes: { 0: false, 1: false, 2: false, 3: false },
  takeover: { 0: false, 1: false, 2: false, 3: false },
  yourToken,
  chat: [],
  logs: [],
  replayEvents: [],
  scores: null,
  scoreNote: null,
})

type SeatOrNull = 0 | 1 | 2 | 3 | null

describe('server#2 共享令牌旁观快照不覆盖座位令牌', () => {
  it('旁观快照（you === null）即使携带旧 yourToken 也不写入共享 localStorage', () => {
    const shared = 'shared-browser-token'
    const rotated = 'rotated-seat-token'
    localStore.setItem('junqi.online.token', rotated)

    // 先由玩家标签页写入轮换后的新令牌，再由旁观标签页收到携带旧令牌的快照
    mod.useJunqi.getState().applyNetSnapshot(snapshotFor(0, rotated))
    expect(localStore.getItem('junqi.online.token')).toBe(rotated)
    mod.useJunqi.getState().applyNetSnapshot(snapshotFor(null, shared))
    expect(localStore.getItem('junqi.online.token')).toBe(rotated)

    // 客户端即使收到服务端修补后的旁观快照（yourToken: null），也不污染座位令牌
    mod.useJunqi.getState().applyNetSnapshot(snapshotFor(null, null))
    expect(localStore.getItem('junqi.online.token')).toBe(rotated)
  })

  it('座位快照（you !== null）仍正常持久化轮换后的新令牌', () => {
    localStore.setItem('junqi.online.token', 'old-token')
    mod.useJunqi.getState().applyNetSnapshot(snapshotFor(0, 'new-rotated-token'))
    expect(localStore.getItem('junqi.online.token')).toBe('new-rotated-token')
    mod.useJunqi.getState().applyNetSnapshot(snapshotFor(null, 'old-token'))
    expect(localStore.getItem('junqi.online.token')).toBe('new-rotated-token')
  })
})
