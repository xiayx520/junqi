import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { RULES_VERSION, type Snapshot } from '../../net/protocol'
import type { Seat } from '../../game/types'
import type { LocalAutosaveDraft } from '../../lib/autosave'

const createMemoryStorage = (): Storage => {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => map.delete(key),
    setItem: (key: string, value: string) => map.set(key, value),
  }
}

let localStore: Storage
let mod: typeof import('../gameStore')
let setupMod: typeof import('../../game/setup')
let engine: typeof import('../../game/engine')
let archiveMod: typeof import('../../lib/replayArchive')
let autosaveMod: typeof import('../../lib/autosave')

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
  setupMod = await import('../../game/setup')
  engine = await import('../../game/engine')
  archiveMod = await import('../../lib/replayArchive')
  autosaveMod = await import('../../lib/autosave')
})

beforeEach(() => {
  localStore.clear()
  const s = mod.useJunqi.getState()
  mod.useJunqi.setState({
    stage: 'setup',
    settings: { ...s.settings, mode: 'hotseat', visibility: 'open' },
    profiles: [
      { seat: 0, name: '求和', score: 0, games: 0, wins: 0, avatar: 0 },
      { seat: 1, name: '求和者', score: 0, games: 0, wins: 0, avatar: 1 },
      { seat: 2, name: '丙', score: 0, games: 0, wins: 0, avatar: 2 },
      { seat: 3, name: '丁', score: 0, games: 0, wins: 0, avatar: 3 },
    ],
    confirmed: { 0: false, 1: false, 2: false, 3: false },
    setupSeat: 0,
    game: null,
    timeline: [],
    replayEvents: [],
    replayIndex: null,
    replayOrigin: null,
    replayPlayerNames: null,
    comments: {},
    currentReplayId: null,
    importedReplayName: null,
    importedReplayFavorite: false,
    replayArchive: [],
    handoff: null,
    modal: 'none',
    paused: false,
    pausedAt: null,
    localModalPausedAt: null,
    drawRequester: null,
    drawDeadline: null,
    roomId: null,
    roomStatus: null,
    mySeat: null,
    onlineRoomClosed: false,
    onlineSessionEpoch: null,
    gameInstanceId: null,
    systemLogs: [],
    toast: null,
  })
})

const startHotseat = () => {
  for (let i = 0; i < 4; i += 1) {
    mod.useJunqi.getState().completeSetup()
    if (mod.useJunqi.getState().handoff) mod.useJunqi.getState().dismissHandoff()
  }
}

const snapshotFor = (overrides: Partial<Snapshot> = {}): Snapshot => {
  const layouts = setupMod.createRandomLayouts(setupMod.mulberry32(31))
  const game = engine.createGame(layouts)
  return {
    type: 'snapshot',
    version: RULES_VERSION,
    roomId: 'room-SEAT',
    you: 1,
    host: 0,
    status: 'play',
    visibility: 'open',
    seats: [
      { seat: 0, name: '甲新', connected: true, confirmed: true, replaying: false },
      { seat: 1, name: '甲', connected: true, confirmed: true, replaying: false },
      { seat: 2, name: '丙', connected: true, confirmed: true, replaying: false },
      { seat: 3, name: '丁', connected: true, confirmed: true, replaying: false },
    ],
    matchParticipants: [
      { seat: 0, name: '甲新' },
      { seat: 1, name: '甲' },
      { seat: 2, name: '丙' },
      { seat: 3, name: '丁' },
    ],
    spectators: [],
    layouts,
    confirmed: { 0: true, 1: true, 2: true, 3: true },
    game,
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
    yourToken: null,
    chat: [],
    logs: [],
    replayEvents: [],
    scores: null,
    scoreNote: null,
    ...overrides,
  }
}

describe('S7 本地复盘事件归属（合法昵称）', () => {
  it('座位 0「求和」与座位 1「求和者」连续跳过，类型与座位均正确且写入归档', () => {
    startHotseat()
    mod.useJunqi.getState().passTurn('skip')
    const first = mod.useJunqi.getState().replayEvents
    expect(first[0]).toMatchObject({
      step: 1,
      text: '求和 选择跳过（1/5）',
      kind: 'skip',
      seat: 0,
    })

    mod.useJunqi.getState().passTurn('skip')
    const second = mod.useJunqi.getState().replayEvents
    expect(second[1]).toMatchObject({
      step: 2,
      text: '求和者 选择跳过（1/5）',
      kind: 'skip',
      seat: 1,
    })

    mod.useJunqi.getState().requestDraw()
    mod.useJunqi.getState().acceptDraw()
    const entry = mod.useJunqi.getState().replayArchive[0]!
    expect(entry.events.slice(0, 2)).toMatchObject([
      { kind: 'skip', seat: 0 },
      { kind: 'skip', seat: 1 },
    ])
  })
})

describe('server#5 客户端优先消费结构化 seat/kind 与旧数据回退', () => {
  it('改名与旧昵称被复用后，历史事件仍归属原座位 0', () => {
    const text = '甲 选择跳过（1/5）'
    const withTimeline = (overrides: Partial<Snapshot>): Snapshot => {
      const snap = snapshotFor(overrides)
      return {
        ...snap,
        timeline: [engine.cloneGame(snap.game!), engine.cloneGame(snap.game!)],
      }
    }
    // 旧数据（无 seat/kind）在当前座位名下会错配到 1 号位
    mod.useJunqi.getState().applyNetSnapshot(
      withTimeline({ replayEvents: [{ step: 1, text }], logs: [text] }),
    )
    expect(mod.useJunqi.getState().replayEvents[0]).toMatchObject({ seat: 1, kind: 'skip' })

    // 服务端下发结构化字段后，归属固定为座位 0
    mod.useJunqi.getState().applyNetSnapshot(
      withTimeline({
        replayEvents: [{ step: 1, text, seat: 0, kind: 'skip' }],
        logs: [text],
      }),
    )
    expect(mod.useJunqi.getState().replayEvents[0]).toMatchObject({
      step: 1,
      text,
      seat: 0,
      kind: 'skip',
    })

    // 系统事件 seat:null 不因昵称「甲」被文本回退错配
    mod.useJunqi.getState().applyNetSnapshot(
      withTimeline({
        replayEvents: [
          { step: 1, text, seat: 0, kind: 'skip' },
          { step: 1, text: '求和请求被拒绝', seat: null, kind: 'draw' },
        ],
      }),
    )
    expect(mod.useJunqi.getState().replayEvents[1]).toMatchObject({
      text: '求和请求被拒绝',
      kind: 'draw',
    })
    expect(mod.useJunqi.getState().replayEvents[1]?.seat).toBeNull()
  })

  it('结构化字段在归档与自动存档载入路径中保留，旧数据回退文本推断', () => {
    const layouts = setupMod.createRandomLayouts(setupMod.mulberry32(31))
    const game = engine.createGame(layouts)
    const timeline = [engine.cloneGame(game)]
    const entry = archiveMod.createArchivedReplay(
      {
        name: '结构化事件归档',
        createdAt: Date.now(),
        mode: 'online',
        playerNames: ['甲新', '甲', '丙', '丁'],
        moveCount: 0,
        winner: null,
        favorite: false,
        rulesVersion: RULES_VERSION,
        timeline,
        events: [
          { id: 1, step: 0, text: '甲 选择跳过（1/5）', seat: 0, kind: 'skip' },
          { id: 2, step: 0, text: '求和者 选择跳过（1/5）' },
          { id: 3, step: 0, text: '求和请求被拒绝', seat: null, kind: 'draw' },
        ],
        comments: {},
        perspective: 0,
      },
      [],
    )
    archiveMod.saveReplayArchive([entry])
    const loaded = archiveMod.loadReplayArchive()[0]!
    expect(loaded.events[0]).toMatchObject({ seat: 0, kind: 'skip' })
    // 旧事件无 seat/kind，回退 improved 文本推断（长昵称优先、动作文案判断）
    expect(loaded.events[1]).toMatchObject({ kind: 'skip' })
    expect(loaded.events[1]?.seat).toBeUndefined()
    expect(loaded.events[2]?.seat).toBeNull()

    const draft: LocalAutosaveDraft = {
      mode: 'hotseat',
      battleSettings: {
        mode: 'hotseat',
        visibility: 'open',
        wordMode: 'two',
        autoRotate: false,
        aiDifficulty: 'heuristic',
        aiTimeBudgetMs: 150,
      },
      game,
      timeline,
      layouts,
      marks: {},
      replayEvents: [
        { id: 1, step: 0, text: '甲 选择跳过（1/5）', seat: 0 as Seat, kind: 'skip' },
        { id: 2, step: 0, text: '求和者 选择跳过（1/5）' },
        { id: 3, step: 0, text: '求和请求被拒绝', seat: null, kind: 'draw' },
      ],
      systemLogs: [],
      strikes: { 0: 0, 1: 0, 2: 0, 3: 0 },
      perspective: 0,
      handoff: null,
      paused: false,
      turnRemainingMs: 30_000,
      instanceId: 'seat-test',
      ownerTabId: 'tab-test',
    }
    expect(autosaveMod.saveAutosave(draft)).toBe(true)
    const saved = autosaveMod.loadAutosave()!
    expect(saved.replayEvents[0]).toMatchObject({ seat: 0, kind: 'skip' })
    expect(saved.replayEvents[1]).toMatchObject({ text: '求和者 选择跳过（1/5）' })
    expect(saved.replayEvents[1]?.seat).toBeUndefined()
    expect(saved.replayEvents[2]?.seat).toBeNull()
  })
})
