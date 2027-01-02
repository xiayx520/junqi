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
    removeItem: (key: string) => map.delete(key),
    setItem: (key: string, value: string) => map.set(key, value),
  }
}

let localStore: Storage
let mod: typeof import('../gameStore')
let movesMod: typeof import('../../game/moves')
let setupMod: typeof import('../../game/setup')
let engine: typeof import('../../game/engine')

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
  mod = await import('../gameStore')
  movesMod = await import('../../game/moves')
  setupMod = await import('../../game/setup')
  engine = await import('../../game/engine')
})

const resetLocal = () => {
  localStore.clear()
  const s = mod.useJunqi.getState()
  mod.useJunqi.setState({
    stage: 'setup',
    settings: { ...s.settings, mode: 'hotseat', visibility: 'open' },
    game: null,
    timeline: [],
    handoff: null,
    paused: false,
    pausedAt: null,
    localModalPausedAt: null,
    modal: 'none',
    replayIndex: null,
    replayOrigin: null,
    replayPlayerNames: null,
    comments: {},
    replayEvents: [],
    currentReplayId: null,
    replayArchive: [],
    drawRequester: null,
    drawDeadline: null,
    confirmed: { 0: false, 1: false, 2: false, 3: false },
    setupSeat: 0,
    lastDispatchSeat: null,
    roomId: null,
    roomStatus: null,
    mySeat: null,
    spectating: false,
    onlineConn: 'idle',
    onlineRoomClosed: false,
    onlineSessionEpoch: null,
    gameInstanceId: null,
    marks: {},
    autoPlay: false,
    systemLogs: [],
    toast: null,
  })
}

const startHotseat = () => {
  for (let i = 0; i < 4; i += 1) {
    mod.useJunqi.getState().completeSetup()
    if (mod.useJunqi.getState().handoff) mod.useJunqi.getState().dismissHandoff()
  }
}

beforeEach(resetLocal)

describe('S4 非阻塞求和弹窗被设置弹窗覆盖后 drawRequester 状态一致', () => {
  it('本地：设置弹窗关闭后回到求和弹窗，时钟保持冻结且棋盘锁定', () => {
    startHotseat()
    const start = mod.useJunqi.getState()
    const move = movesMod.getAllLegalMoves(start.game!, start.game!.turn)[0]!
    mod.useJunqi.getState().requestDraw()
    const pending = mod.useJunqi.getState()
    expect(pending.modal).toBe('draw')
    expect(pending.drawRequester).toBe(0)
    expect(pending.localModalPausedAt).not.toBeNull()

    mod.useJunqi.getState().openModal('settings')
    expect(mod.useJunqi.getState().modal).toBe('settings')
    expect(mod.useJunqi.getState().drawRequester).toBe(0)

    mod.useJunqi.getState().closeModal()
    const restored = mod.useJunqi.getState()
    expect(restored.modal).toBe('draw')
    expect(restored.drawRequester).toBe(0)
    expect(restored.localModalPausedAt).toBe(pending.localModalPausedAt)
    expect(restored.turnStartedAt).toBe(pending.turnStartedAt)

    mod.useJunqi.getState().selectBoardNode(move.from)
    expect(mod.useJunqi.getState().selected).toBeNull()
    mod.useJunqi.getState().performMove(move.to)
    expect(mod.useJunqi.getState().game?.moveCount).toBe(start.game!.moveCount)
    expect(mod.useJunqi.getState().drawRequester).toBe(0)

    // 明确拒绝后恢复计时并可继续走子
    mod.useJunqi.getState().declineDraw()
    const declined = mod.useJunqi.getState()
    expect(declined.modal).toBe('none')
    expect(declined.drawRequester).toBeNull()
    expect(declined.localModalPausedAt).toBeNull()
    expect(declined.turnStartedAt).toBeGreaterThan(pending.turnStartedAt)
    expect(declined.replayEvents.map((event) => event.text)).toContain('求和请求被拒绝')
  })

  it('本地：performMove 终局分支清空 drawRequester/drawDeadline', () => {
    startHotseat()
    // 人为构造仅剩一步即可判和的终局，并在挂起求和状态下走子（绕过 modal 检查以验证终局清理）
    const state = mod.useJunqi.getState()
    const move = movesMod.getAllLegalMoves(state.game!, state.game!.turn)[0]!
    mod.useJunqi.setState({ drawRequester: 0, drawDeadline: Date.now() + 10_000 })
    mod.useJunqi.getState().selectBoardNode(move.from)
    mod.useJunqi.getState().performMove(move.to)
    // 非终局分支不应清理（S4 仅要求终局分支补清）
    expect(mod.useJunqi.getState().drawRequester).toBe(0)

    const beforeEnd = mod.useJunqi.getState()
    const terminalMove = movesMod.getAllLegalMoves(beforeEnd.game!, beforeEnd.game!.turn)[0]!
    const terminal = engine.cloneGame(beforeEnd.game!)
    terminal.winner = 'draw'
    mod.useJunqi.setState({
      game: terminal,
      selected: terminalMove.from,
      legalTargets: [terminalMove.to],
      modal: 'none',
      drawRequester: 0,
      drawDeadline: Date.now() + 10_000,
    })
    mod.useJunqi.getState().performMove(terminalMove.to)
    const ended = mod.useJunqi.getState()
    expect(ended.stage).toBe('end')
    expect(ended.drawRequester).toBeNull()
    expect(ended.drawDeadline).toBeNull()
    expect(ended.localModalPausedAt).toBeNull()
  })

  it('联机：设置弹窗关闭后回到求和弹窗，后续带投票快照仍展示投票入口', () => {
    const layouts = setupMod.createRandomLayouts(setupMod.mulberry32(31))
    const game = engine.createGame(layouts)
    const snapshot = (overrides: Partial<Snapshot> = {}): Snapshot => ({
      type: 'snapshot',
      version: RULES_VERSION,
      roomId: 'room-D',
      you: 1,
      host: 0,
      status: 'play',
      visibility: 'open',
      seats: [
        { seat: 0, name: 'A', connected: true, confirmed: true, replaying: false },
        { seat: 1, name: 'B', connected: true, confirmed: true, replaying: false },
        { seat: 2, name: 'C', connected: true, confirmed: true, replaying: false },
        { seat: 3, name: 'D', connected: true, confirmed: true, replaying: false },
      ],
      matchParticipants: [
        { seat: 0, name: 'A' },
        { seat: 1, name: 'B' },
        { seat: 2, name: 'C' },
        { seat: 3, name: 'D' },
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
      drawRequester: 0,
      drawVotes: { 0: null, 1: null, 2: null, 3: null },
      drawDeadline: Date.now() + 15_000,
      restartVotes: { 0: false, 1: false, 2: false, 3: false },
      takeover: { 0: false, 1: false, 2: false, 3: false },
      yourToken: null,
      chat: [],
      logs: ['A 请求求和，等待其他玩家 15 秒内确认'],
      replayEvents: [{ step: 0, text: 'A 请求求和，等待其他玩家 15 秒内确认' }],
      scores: null,
      scoreNote: null,
      ...overrides,
    })
    mod.useJunqi.getState().applyNetSnapshot(snapshot())
    expect(mod.useJunqi.getState().modal).toBe('draw')

    mod.useJunqi.getState().openModal('settings')
    expect(mod.useJunqi.getState().modal).toBe('settings')
    mod.useJunqi.getState().closeModal()
    expect(mod.useJunqi.getState().modal).toBe('draw')
    expect(mod.useJunqi.getState().drawRequester).toBe(0)

    mod.useJunqi
      .getState()
      .applyNetSnapshot(snapshot({ drawVotes: { 0: null, 1: true, 2: null, 3: null } }))
    const later = mod.useJunqi.getState()
    expect(later.modal).toBe('draw')
    expect(later.drawRequester).toBe(0)
    expect(later.onlineVotes).toEqual({ 0: null, 1: true, 2: null, 3: null })
  })

  it('联机：玩家主动关闭求和弹窗后不被后续快照强行弹回；关闭覆盖的设置弹窗仍回到求和弹窗', () => {
    const layouts = setupMod.createRandomLayouts(setupMod.mulberry32(31))
    const game = engine.createGame(layouts)
    const snapshot = (overrides: Partial<Snapshot> = {}): Snapshot => ({
      type: 'snapshot',
      version: RULES_VERSION,
      roomId: 'room-D2',
      you: 1,
      host: 0,
      status: 'play',
      visibility: 'open',
      seats: [
        { seat: 0, name: 'A', connected: true, confirmed: true, replaying: false },
        { seat: 1, name: 'B', connected: true, confirmed: true, replaying: false },
        { seat: 2, name: 'C', connected: true, confirmed: true, replaying: false },
        { seat: 3, name: 'D', connected: true, confirmed: true, replaying: false },
      ],
      matchParticipants: [
        { seat: 0, name: 'A' },
        { seat: 1, name: 'B' },
        { seat: 2, name: 'C' },
        { seat: 3, name: 'D' },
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
      drawRequester: 0,
      drawVotes: { 0: null, 1: null, 2: null, 3: null },
      drawDeadline: Date.now() + 15_000,
      restartVotes: { 0: false, 1: false, 2: false, 3: false },
      takeover: { 0: false, 1: false, 2: false, 3: false },
      yourToken: null,
      chat: [],
      logs: ['A 请求求和，等待其他玩家 15 秒内确认'],
      replayEvents: [{ step: 0, text: 'A 请求求和，等待其他玩家 15 秒内确认' }],
      scores: null,
      scoreNote: null,
      ...overrides,
    })
    mod.useJunqi.getState().applyNetSnapshot(snapshot())
    expect(mod.useJunqi.getState().modal).toBe('draw')

    // 玩家点关闭（X / Escape）：request 仍在服务端等待，不强制把弹窗弹回来
    mod.useJunqi.getState().closeModal()
    expect(mod.useJunqi.getState().modal).toBe('none')
    expect(mod.useJunqi.getState().drawRequester).toBe(0)
    mod.useJunqi
      .getState()
      .applyNetSnapshot(snapshot({ drawVotes: { 0: null, 1: true, 2: null, 3: null } }))
    expect(mod.useJunqi.getState().modal).toBe('none')

    // 关闭覆盖的设置弹窗不是放弃求和：回到求和弹窗，仍可看到最新投票
    mod.useJunqi.getState().openModal('settings')
    mod.useJunqi.getState().closeModal()
    expect(mod.useJunqi.getState().modal).toBe('draw')
    expect(mod.useJunqi.getState().onlineVotes).toEqual({ 0: null, 1: true, 2: null, 3: null })
  })
})
