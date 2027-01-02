import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { RULES_VERSION, type Snapshot } from '../../net/protocol'
import type { Seat } from '../../game/types'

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
let engine: typeof import('../../game/engine')
let setupMod: typeof import('../../game/setup')
let movesMod: typeof import('../../game/moves')
let archiveMod: typeof import('../../lib/replayArchive')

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
  engine = await import('../../game/engine')
  setupMod = await import('../../game/setup')
  movesMod = await import('../../game/moves')
  archiveMod = await import('../../lib/replayArchive')
})

const makeLayouts = (seed = 404) => setupMod.createRandomLayouts(setupMod.mulberry32(seed))

const baseSnapshot = (
  layouts: ReturnType<typeof setupMod.createRandomLayouts>,
  overrides: Partial<Snapshot> = {},
): Snapshot => ({
  type: 'snapshot',
  version: RULES_VERSION,
  roomId: 'room-A',
  you: 0,
  host: 0,
  status: 'play',
  visibility: 'open',
  seats: [
    { seat: 0, name: 'P0', connected: true, confirmed: true, replaying: false },
    { seat: 1, name: 'P1', connected: true, confirmed: true, replaying: false },
    { seat: 2, name: 'P2', connected: true, confirmed: true, replaying: false },
    { seat: 3, name: 'P3', connected: true, confirmed: true, replaying: false },
  ],
  matchParticipants: [
    { seat: 0, name: 'P0' },
    { seat: 1, name: 'P1' },
    { seat: 2, name: 'P2' },
    { seat: 3, name: 'P3' },
  ],
  spectators: [],
  layouts,
  confirmed: { 0: true, 1: true, 2: true, 3: true },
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
  yourToken: null,
  chat: [],
  logs: [],
  replayEvents: [],
  scores: null,
  scoreNote: null,
  ...overrides,
})

const endSnapshot = (
  layouts: ReturnType<typeof setupMod.createRandomLayouts>,
  game: ReturnType<typeof engine.createGame>,
  winner: 0 | 1 | 'draw' = 0,
  roomId = 'room-A',
) => {
  const ended = engine.cloneGame(game)
  ended.winner = winner
  ended.moveCount = 1
  return baseSnapshot(layouts, {
    roomId,
    status: 'end',
    game: ended,
    timeline: [engine.cloneGame(game), engine.cloneGame(ended)],
    logs: ['对局结束'],
    scores: { 0: 10, 1: 0, 2: 10, 3: 0 },
    scoreNote: '测试结算',
  })
}

const finishLocalGame = () => {
  for (let i = 0; i < 4; i += 1) {
    mod.useJunqi.getState().completeSetup()
    if (mod.useJunqi.getState().handoff) mod.useJunqi.getState().dismissHandoff()
  }
  mod.useJunqi.getState().requestDraw()
  mod.useJunqi.getState().acceptDraw()
}

beforeEach(() => {
  localStore.clear()
  const s = mod.useJunqi.getState()
  mod.useJunqi.setState({
    stage: 'setup',
    settings: { ...s.settings, mode: 'hotseat', visibility: 'open' },
    layouts: makeLayouts(1),
    confirmed: { 0: false, 1: false, 2: false, 3: false },
    setupSeat: 0,
    setupSelected: null,
    setupErrors: [],
    lastDispatchSeat: null,
    game: null,
    timeline: [],
    replayIndex: null,
    replayForward: false,
    replayOrigin: null,
    replaySpeed: 1,
    replayEvents: [],
    replayPlayerNames: null,
    currentReplayId: null,
    importedReplayName: null,
    importedReplayFavorite: false,
    comments: {},
    marks: {},
    autoPlay: false,
    handoff: null,
    pendingPlayHandoff: false,
    modal: 'none',
    paused: false,
    pausedAt: null,
    localModalPausedAt: null,
    drawRequester: null,
    drawDeadline: null,
    selected: null,
    legalTargets: [],
    effect: null,
    roomId: null,
    roomStatus: null,
    mySeat: null,
    spectating: false,
    onlineConn: 'idle',
    onlineError: null,
    onlineSessionEpoch: null,
    onlineRoomClosed: false,
    gameInstanceId: null,
    replayArchive: [],
    systemLogs: [],
    toast: null,
  })
})

describe('S1 / S2 跨局复盘附属状态重置', () => {
  it('S1-A 联机重开后 setup 快照清空 comments，新一局结算归档不带旧评论', () => {
    const layouts = makeLayouts(11)
    const game = engine.createGame(layouts)
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, { status: 'play', game, logs: ['对局开始'] }),
    )
    mod.useJunqi.getState().applyNetSnapshot(endSnapshot(layouts, game))
    mod.useJunqi.getState().startReplay()
    mod.useJunqi.getState().addComment(1, 'old-online-comment')
    expect(mod.useJunqi.getState().comments).toEqual({ 1: 'old-online-comment' })

    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, {
        status: 'setup',
        game: null,
        timeline: null,
        confirmed: { 0: false, 1: false, 2: false, 3: false },
        logs: ['新的一局开始'],
      }),
    )
    expect(mod.useJunqi.getState().comments).toEqual({})
    expect(mod.useJunqi.getState().currentReplayId).toBeNull()

    const layouts2 = makeLayouts(22)
    const game2 = engine.createGame(layouts2)
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts2, { status: 'play', game: game2, logs: ['新一局开始'] }),
    )
    mod.useJunqi.getState().applyNetSnapshot(endSnapshot(layouts2, game2))
    const state = mod.useJunqi.getState()
    expect(state.comments).toEqual({})
    expect(state.replayArchive[0]?.comments).toEqual({})
  })

  it('S1-B 联机评论后退出联机开本地新局，本地归档不带联机评论', () => {
    const layouts = makeLayouts(11)
    const game = engine.createGame(layouts)
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, { status: 'play', game, logs: ['对局开始'] }),
    )
    mod.useJunqi.getState().applyNetSnapshot(endSnapshot(layouts, game))
    mod.useJunqi.getState().startReplay()
    mod.useJunqi.getState().addComment(1, 'online-leak')
    mod.useJunqi.getState().onlineLeave()

    const left = mod.useJunqi.getState()
    expect(left.comments).toEqual({})
    expect(left.currentReplayId).toBeNull()
    expect(left.importedReplayName).toBeNull()
    expect(left.importedReplayFavorite).toBe(false)
    expect(left.replayPlayerNames).toBeNull()

    finishLocalGame()
    const ended = mod.useJunqi.getState()
    expect(ended.comments).toEqual({})
    expect(ended.replayArchive[0]?.comments).toEqual({})
    expect(ended.replayArchive[0]?.mode).not.toBe('online')
  })

  it('S1-C startPartial 本地新局清空 comments 与 replayPlayerNames', () => {
    mod.useJunqi.setState({
      comments: { 1: 'stale' },
      replayPlayerNames: ['甲', '乙', '丙', '丁'],
    })
    finishLocalGame()
    const state = mod.useJunqi.getState()
    expect(state.comments).toEqual({})
    expect(state.replayPlayerNames).toBeNull()
    expect(state.replayArchive[0]?.comments).toEqual({})
  })

  it('S2-A 从本地已结束复盘旁观已结束联机房间：评论不污染旧归档，可收录当前复盘', () => {
    finishLocalGame()
    mod.useJunqi.getState().startReplay()
    mod.useJunqi.getState().addComment(1, 'local-old-comment')
    const oldId = mod.useJunqi.getState().currentReplayId
    expect(oldId).toBeTruthy()
    mod.useJunqi.getState().exitReplay()

    const layouts = makeLayouts(99)
    const game = engine.createGame(layouts)
    const ended = engine.cloneGame(game)
    ended.winner = 0
    ended.moveCount = 3
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, {
        roomId: 'room-Z',
        status: 'end',
        you: null,
        game: ended,
        timeline: [engine.cloneGame(game), engine.cloneGame(ended)],
        logs: ['A、C 一方获胜'],
      }),
    )
    const joined = mod.useJunqi.getState()
    expect(joined.currentReplayId).toBeNull()
    expect(joined.comments).toEqual({})
    expect(joined.importedReplayName).toBeNull()
    expect(joined.importedReplayFavorite).toBe(false)
    expect(joined.replayPlayerNames).toBeNull()
    expect(joined.marks).toEqual({})
    expect(joined.autoPlay).toBe(false)
    expect(joined.replaySpeed).toBe(1)

    mod.useJunqi.getState().startReplay()
    mod.useJunqi.getState().addComment(1, 'room-comment-wrong-target')
    const oldEntry = mod.useJunqi.getState().replayArchive.find((item) => item.id === oldId)
    const persistedOld = archiveMod.loadReplayArchive().find((item) => item.id === oldId)
    expect(oldEntry?.comments).toEqual({ 1: 'local-old-comment' })
    expect(persistedOld?.comments).toEqual({ 1: 'local-old-comment' })

    mod.useJunqi.getState().showToast('reset')
    mod.useJunqi.getState().saveCurrentReplayToLibrary()
    const saved = mod.useJunqi.getState()
    expect(saved.toast).toBe('已收录到最近对局')
    expect(saved.replayArchive.length).toBe(2)
  })

  it('S2-B 从本地进行中对局旁观联机进行中房间：local marks 不串局且时间线不合并', () => {
    for (let i = 0; i < 4; i += 1) {
      mod.useJunqi.getState().completeSetup()
      if (mod.useJunqi.getState().handoff) mod.useJunqi.getState().dismissHandoff()
    }
    const localPlay = mod.useJunqi.getState()
    const pieceId = Object.keys(localPlay.game!.board).find((id) => localPlay.game!.board[id])!
    mod.useJunqi.getState().setPieceMark(pieceId, 'alert')
    const mv = movesMod.getAllLegalMoves(localPlay.game!, localPlay.game!.turn)[0]!
    mod.useJunqi.getState().selectBoardNode(mv.from)
    mod.useJunqi.getState().performMove(mv.to)
    expect(mod.useJunqi.getState().timeline).toHaveLength(2)

    const layouts = makeLayouts(1234)
    const roomGame = engine.createGame(layouts)
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, {
        roomId: 'room-LIVE',
        status: 'play',
        you: null,
        game: roomGame,
        timeline: null,
        logs: ['新房间开局'],
      }),
    )
    const spectating = mod.useJunqi.getState()
    expect(spectating.marks).toEqual({})
    expect(spectating.timeline).toHaveLength(1)
    expect(spectating.timeline[0]?.moveCount).toBe(0)
    expect(spectating.timeline.map((frame) => frame.record?.index ?? null)).toEqual([null])
  })

  it('S2-C 从导入复盘旁观联机房间：导入名/收藏/评论残留被清空', () => {
    const layouts = makeLayouts(77)
    const game = engine.createGame(layouts)
    const ended = engine.cloneGame(game)
    ended.winner = 0
    ended.moveCount = 2
    mod.useJunqi.setState({
      stage: 'end',
      replayIndex: 0,
      replayOrigin: 'import',
      game: engine.cloneGame(ended),
      timeline: [engine.cloneGame(game), engine.cloneGame(ended)],
      importedReplayName: 'OLD-IMPORTED-NAME',
      importedReplayFavorite: true,
      comments: { 1: 'old-import-comment' },
      replayPlayerNames: ['甲', '乙', '丙', '丁'],
    })
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(makeLayouts(88), {
        roomId: 'room-Z',
        status: 'end',
        you: null,
        game: engine.cloneGame(ended),
        timeline: [engine.cloneGame(game), engine.cloneGame(ended)],
      }),
    )
    const state = mod.useJunqi.getState()
    expect(state.importedReplayName).toBeNull()
    expect(state.importedReplayFavorite).toBe(false)
    expect(state.comments).toEqual({})
    expect(state.replayPlayerNames).toBeNull()
    expect(state.currentReplayId).toBeNull()
  })
})

describe('S2-D 同房间后续快照保留复盘附属状态', () => {
  it('同房间新快照不清空标记、评论与播放设置', () => {
    const layouts = makeLayouts(321)
    const game = engine.createGame(layouts)
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, { status: 'play', game, logs: ['开局'] }),
    )
    const pieceId = Object.keys(game.board).find((id) => game.board[id])!
    mod.useJunqi.getState().setPieceMark(pieceId, 'alert')

    const next = engine.cloneGame(game)
    next.moveCount = 1
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, { status: 'play', game: next, logs: ['开局', '聊天'] }),
    )
    expect(mod.useJunqi.getState().marks[pieceId]).toBe('alert')

    const ended = endSnapshot(layouts, next)
    mod.useJunqi.getState().applyNetSnapshot(ended)
    mod.useJunqi.getState().startReplay()
    mod.useJunqi.getState().addComment(1, 'keep-me')
    mod.useJunqi.getState().setReplaySpeed(2)
    // 同一房间的后续 end 快照（如他人改名/聊天）不能清掉本地复盘输入
    mod.useJunqi.getState().applyNetSnapshot(ended)
    const after = mod.useJunqi.getState()
    expect(after.comments).toEqual({ 1: 'keep-me' })
    expect(after.replaySpeed).toBe(2)
    expect(after.marks[pieceId]).toBe('alert')
  })
})

describe('S3 联机时间线房间来源守卫', () => {
  it('同房间连续快照仍增量合并，不出现回退或重复追加', () => {
    const layouts = makeLayouts(1234)
    const game = engine.createGame(layouts)
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, { status: 'play', game, timeline: null, logs: ['开局'] }),
    )
    expect(mod.useJunqi.getState().timeline).toHaveLength(1)
    const next = engine.cloneGame(game)
    next.moveCount = 1
    next.turn = 1
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, { status: 'play', game: next, timeline: null, logs: ['开局', '聊天'] }),
    )
    expect(mod.useJunqi.getState().timeline).toHaveLength(2)
    // 重复广播替换末帧
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, { status: 'play', game: next, timeline: null, logs: ['开局', '聊天'] }),
    )
    expect(mod.useJunqi.getState().timeline).toHaveLength(2)
  })
})

describe('S5 exitReplay 回布阵会话重建', () => {
  it('退出归档复盘后重置 confirmed/setupSeat/handoff，一次 completeSetup 不直接开局', () => {
    finishLocalGame()
    const entry = mod.useJunqi.getState().replayArchive[0]!
    mod.useJunqi.getState().openArchivedReplay(entry.id)
    mod.useJunqi.getState().exitReplay()
    const afterExit = mod.useJunqi.getState()
    expect(afterExit.stage).toBe('setup')
    expect(afterExit.confirmed).toEqual({ 0: false, 1: false, 2: false, 3: false })
    expect(afterExit.setupSeat).toBe(0)
    expect(afterExit.handoff).toBeNull()
    expect(afterExit.lastDispatchSeat).toBeNull()

    mod.useJunqi.getState().completeSetup()
    const afterOne = mod.useJunqi.getState()
    expect(afterOne.stage).toBe('setup')
    expect(afterOne.confirmed).toEqual({ 0: true, 1: false, 2: false, 3: false })
    expect(afterOne.handoff?.seat).toBe(1)
  })
})

describe('S6 晚到旧房间快照归属守卫', () => {
  it('onlineLeave 后旧房间晚到快照不恢复 online、不覆盖本地状态', () => {
    const layouts = makeLayouts(11)
    const game = engine.createGame(layouts)
    const playSnapshot = baseSnapshot(layouts, {
      status: 'play',
      game,
      timeline: null,
      logs: ['对局进行中'],
    })
    mod.useJunqi.getState().applyNetSnapshot(playSnapshot)
    mod.useJunqi.setState({ stage: 'play', roomStatus: 'play' })
    mod.useJunqi.getState().onlineLeave()
    const left = mod.useJunqi.getState()
    expect(left.roomId).toBeNull()
    expect(left.onlineRoomClosed).toBe(true)
    expect(left.settings.mode).toBe('hotseat')

    mod.useJunqi.getState().applyNetSnapshot(playSnapshot)
    const afterLate = mod.useJunqi.getState()
    expect(afterLate.settings.mode).toBe('hotseat')
    expect(afterLate.roomId).toBeNull()
    expect(afterLate.stage).toBe('setup')
    expect(afterLate.game).toBeNull()
  })

  it('onlineExitReplaced 后旧房间晚到快照同样丢弃', () => {
    const layouts = makeLayouts(11)
    const game = engine.createGame(layouts)
    const playSnapshot = baseSnapshot(layouts, { status: 'play', game, timeline: null })
    mod.useJunqi.getState().applyNetSnapshot(playSnapshot)
    mod.useJunqi.getState().onlineExitReplaced()
    const replaced = mod.useJunqi.getState()
    expect(replaced.roomId).toBeNull()
    mod.useJunqi.getState().applyNetSnapshot(playSnapshot)
    expect(mod.useJunqi.getState().settings.mode).toBe('hotseat')
    expect(mod.useJunqi.getState().roomId).toBeNull()
  })

  it('连接代次更旧的快照被丢弃，合法进入房间的首个快照与更晚代次重连快照仍生效', () => {
    const layouts = makeLayouts(11)
    const game = engine.createGame(layouts)
    const snap = baseSnapshot(layouts, { status: 'play', game, timeline: null })
    mod.useJunqi.getState().applyNetSnapshot(snap, 10)
    expect(mod.useJunqi.getState().roomId).toBe('room-A')
    expect(mod.useJunqi.getState().onlineSessionEpoch).toBe(10)

    // 旧连接的已入队消息（代次 9）
    const stale = engine.cloneGame(game)
    stale.moveCount = 5
    mod.useJunqi.getState().applyNetSnapshot(baseSnapshot(layouts, { game: stale }), 9)
    expect(mod.useJunqi.getState().game?.moveCount).toBe(0)

    // 新连接（代次 11）重连同源房间
    const fresh = engine.cloneGame(game)
    fresh.moveCount = 1
    mod.useJunqi.getState().applyNetSnapshot(baseSnapshot(layouts, { game: fresh }), 11)
    expect(mod.useJunqi.getState().game?.moveCount).toBe(1)
    expect(mod.useJunqi.getState().onlineSessionEpoch).toBe(11)
  })

  it('合法进入新房间的首个快照能正常建立联机会话', () => {
    const layouts = makeLayouts(55)
    const game = engine.createGame(layouts)
    mod.useJunqi.getState().onlineJoin('ROOM1')
    mod.useJunqi.getState().applyNetSnapshot(
      baseSnapshot(layouts, {
        roomId: 'ROOM1',
        you: 1 as Seat,
        status: 'play',
        game,
        timeline: null,
      }),
    )
    const state = mod.useJunqi.getState()
    expect(state.settings.mode).toBe('online')
    expect(state.roomId).toBe('ROOM1')
    expect(state.mySeat).toBe(1)
    expect(state.onlineRoomClosed).toBe(false)
  })
})
