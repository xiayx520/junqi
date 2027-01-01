import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloneGame, createGame } from '../../game/engine'
import { getAllLegalMoves } from '../../game/moves'
import { createRandomLayouts, mulberry32 } from '../../game/setup'
import type { GameState } from '../../game/types'

const aiMock = vi.hoisted(() => ({
  chooseAiMoveAsync: vi.fn(),
}))

vi.mock('../../game/aiClient', () => ({
  chooseAiMoveAsync: aiMock.chooseAiMoveAsync,
}))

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

let mod: typeof import('../gameStore')

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const startAiTurn = (): GameState => {
  const layouts = createRandomLayouts(mulberry32(20270101))
  const base = createGame(layouts)
  const game: GameState = { ...base, turn: 1 }
  mod.useJunqi.setState({
    stage: 'play',
    settings: {
      ...mod.useJunqi.getState().settings,
      mode: 'ai',
      visibility: 'open',
      aiDifficulty: 'heuristic',
    },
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
    aiRetryCount: 0,
    toast: null,
  })
  return game
}

beforeAll(async () => {
  const noop = () => {}
  Object.defineProperty(globalThis, 'localStorage', {
    value: createMemoryStorage(),
    configurable: true,
  })
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: createMemoryStorage(),
    configurable: true,
  })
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
  URL.createObjectURL = () => 'blob:test'
  URL.revokeObjectURL = () => {}
  mod = await import('../gameStore')
})

beforeEach(() => {
  aiMock.chooseAiMoveAsync.mockReset()
})

describe('AI 回合失败恢复（R3A-05）', () => {
  it('AI 抛错后失败计数递增并弹出重试 toast', async () => {
    aiMock.chooseAiMoveAsync.mockRejectedValue(new Error('boom'))
    const game = startAiTurn()
    mod.useJunqi.getState().runAiTurn()
    await flush()
    const state = mod.useJunqi.getState()
    expect(state.aiRetryCount).toBe(1)
    expect(state.toast).toBe('AI 行动失败，正在重试')
    expect(state.game).toBe(game)
  })

  it('连续失败达到上限后提示刷新页面或重开对局', async () => {
    aiMock.chooseAiMoveAsync.mockRejectedValue(new Error('boom'))
    startAiTurn()
    for (let attempt = 0; attempt < 3; attempt += 1) {
      mod.useJunqi.getState().runAiTurn()
      await flush()
    }
    const state = mod.useJunqi.getState()
    expect(state.aiRetryCount).toBe(3)
    expect(state.toast).toBe('AI 行动失败，请刷新页面或重开对局')
  })

  it('AI 成功走子后失败计数清零', async () => {
    aiMock.chooseAiMoveAsync.mockRejectedValueOnce(new Error('boom'))
    const game = startAiTurn()
    mod.useJunqi.getState().runAiTurn()
    await flush()
    expect(mod.useJunqi.getState().aiRetryCount).toBe(1)

    const move = getAllLegalMoves(game, 1)[0]
    aiMock.chooseAiMoveAsync.mockResolvedValueOnce(move)
    mod.useJunqi.getState().runAiTurn()
    await flush()
    const state = mod.useJunqi.getState()
    expect(state.aiRetryCount).toBe(0)
    expect(state.game?.moveCount).toBe(game.moveCount + 1)
  })

  it('暂停期间 AI 失败不累计重试次数也不弹重试 toast', async () => {
    let rejectFn!: (error: Error) => void
    aiMock.chooseAiMoveAsync.mockImplementation(
      () => new Promise((_, reject) => { rejectFn = reject }),
    )
    startAiTurn()
    mod.useJunqi.getState().runAiTurn()
    mod.useJunqi.getState().togglePause()
    expect(mod.useJunqi.getState().paused).toBe(true)
    rejectFn(new Error('boom'))
    await flush()
    const state = mod.useJunqi.getState()
    expect(state.aiRetryCount).toBe(0)
    expect(state.toast).toBeNull()
  })

  it('弹窗打开期间 AI 失败不累计重试次数也不弹重试 toast', async () => {
    let rejectFn!: (error: Error) => void
    aiMock.chooseAiMoveAsync.mockImplementation(
      () => new Promise((_, reject) => { rejectFn = reject }),
    )
    startAiTurn()
    mod.useJunqi.getState().runAiTurn()
    mod.useJunqi.getState().openModal('settings')
    expect(mod.useJunqi.getState().modal).toBe('settings')
    rejectFn(new Error('boom'))
    await flush()
    const state = mod.useJunqi.getState()
    expect(state.aiRetryCount).toBe(0)
    expect(state.toast).toBeNull()
  })
})
