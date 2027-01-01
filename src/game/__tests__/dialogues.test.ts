import { describe, expect, it } from 'vitest'
import { DIALOGUES, pickDialogue } from '../../content/dialogues'
import { createAiGameLayouts } from '../aiLayout'
import { createGame } from '../engine'
import {
  deriveDialogueCandidates,
  type DialogueCandidateInput,
  type DialogueEvent,
} from '../publicView'
import { mulberry32 } from '../setup'
import type { GameState, MoveRecord, Seat, Team } from '../types'

const off = { 0: false, 1: false, 2: false, 3: false } as Record<Seat, boolean>

const makeGame = (overrides: Partial<GameState> = {}): GameState => ({
  board: {},
  turn: 0,
  moveCount: 0,
  noCaptureMoves: 0,
  eliminated: { ...off },
  revealedFlags: { ...off },
  winner: null,
  lastMove: null,
  record: null,
  ...overrides,
})

const makeRecord = (overrides: Partial<MoveRecord> = {}): MoveRecord => ({
  index: 1,
  seat: 0,
  from: 'h0-5-2',
  to: 'h2-1-2',
  pieceType: 'companyCommander',
  pieceId: 'p1',
  capturedType: 'platoonCommander',
  capturedOwner: 2,
  outcome: 'attackerWins',
  commanderDown: false,
  ...overrides,
})

const makeInput = (overrides: Partial<DialogueCandidateInput> = {}): DialogueCandidateInput => ({
  stage: 'play',
  game: makeGame(),
  handoff: false,
  replayIndex: null,
  autoPlay: false,
  viewerSeat: 0,
  turnStartedAt: 1000,
  drawRequester: null,
  ...overrides,
})

const EVENTS: DialogueEvent[] = [
  'start',
  'capture',
  'captured',
  'flagReveal',
  'teammateOut',
  'drawRequest',
  'win',
  'lose',
]

describe('角色台词候选推导', () => {
  it('开局由首走座位说话，并使用开局时间作为 key', () => {
    const candidates = deriveDialogueCandidates(makeInput({ game: makeGame({ turn: 2 }) }))
    expect(candidates).toEqual([
      { key: 'start:1000', groupId: 'start:1000', seat: 2, event: 'start' },
    ])
  })

  it('布阵、交接、复盘、自动播放期间保持静默', () => {
    expect(deriveDialogueCandidates(makeInput({ stage: 'setup' }))).toEqual([])
    expect(deriveDialogueCandidates(makeInput({ handoff: true }))).toEqual([])
    expect(deriveDialogueCandidates(makeInput({ replayIndex: 0 }))).toEqual([])
    expect(deriveDialogueCandidates(makeInput({ autoPlay: true }))).toEqual([])
    expect(deriveDialogueCandidates(makeInput({ game: null }))).toEqual([])
  })

  it('进攻得手时攻方说吃子、守方说被吃，且同属一个事件组', () => {
    const game = makeGame({
      moveCount: 1,
      record: makeRecord({ outcome: 'attackerWins', seat: 0, capturedOwner: 2 }),
    })
    const candidates = deriveDialogueCandidates(makeInput({ game }))
    expect(candidates).toEqual([
      { key: 'move:1:capture:0', groupId: 'move:1', seat: 0, event: 'capture' },
      { key: 'move:1:captured:2', groupId: 'move:1', seat: 2, event: 'captured' },
    ])
  })

  it('防守方获胜与同归于尽按走子后棋盘或记录推导双方座位', () => {
    const defenderWins = makeInput({
      game: makeGame({
        moveCount: 1,
        board: { 'h2-1-2': { id: 'd1', type: 'mine', owner: 2 } },
        record: makeRecord({
          outcome: 'defenderWins',
          seat: 0,
          capturedOwner: null,
          capturedType: null,
        }),
      }),
    })
    const defense = deriveDialogueCandidates(defenderWins)
    expect(defense.map((item) => [item.seat, item.event])).toEqual([
      [0, 'captured'],
      [2, 'capture'],
    ])

    const bothDie = makeInput({
      game: makeGame({
        moveCount: 1,
        record: makeRecord({ outcome: 'bothDie', seat: 1, capturedOwner: 3 }),
      }),
    })
    const mutual = deriveDialogueCandidates(bothDie)
    expect(mutual.map((item) => [item.seat, item.event])).toEqual([
      [1, 'captured'],
      [3, 'captured'],
    ])
  })

  it('亮旗由仍在场的对手阵营发言，队友出局由存活队友发言', () => {
    const game = makeGame({
      revealedFlags: { ...off, 0: true },
      eliminated: { ...off, 1: true },
    })
    const candidates = deriveDialogueCandidates(makeInput({ game }))
    expect(candidates).toContainEqual({
      key: 'flag:0',
      groupId: 'flag:0',
      seat: 3,
      event: 'flagReveal',
    })
    expect(candidates).toContainEqual({
      key: 'out:1',
      groupId: 'out:1',
      seat: 3,
      event: 'teammateOut',
    })
  })

  it('对位双人局空位不生成队友出局台词，真实 2v2 队友出局仍生成', () => {
    const duelState = (first: Seat, second: Seat): GameState => {
      const layouts = createAiGameLayouts(mulberry32(5))
      const teams: Record<Seat, Team> = { 0: 0, 1: 0, 2: 0, 3: 0 }
      teams[first] = 0
      teams[second] = 1
      const game = createGame(layouts, teams)
      for (const seat of [0, 1, 2, 3] as Seat[]) {
        if (seat !== first && seat !== second) game.eliminated[seat] = true
      }
      if (game.eliminated[game.turn]) game.turn = first
      return game
    }
    for (const [first, second] of [
      [0, 2],
      [1, 3],
      [2, 0],
      [3, 1],
    ] as Array<[Seat, Seat]>) {
      const game = duelState(first, second)
      const candidates = deriveDialogueCandidates({
        stage: 'play',
        game,
        handoff: false,
        replayIndex: null,
        viewerSeat: first,
        turnStartedAt: 123,
      })
      expect({
        first,
        second,
        teammateOut: candidates.filter((item) => item.event === 'teammateOut'),
      }).toEqual({ first, second, teammateOut: [] })
    }

    const teamGame = createGame(createAiGameLayouts(mulberry32(5)), {
      0: 0,
      1: 1,
      2: 0,
      3: 1,
    })
    teamGame.eliminated[2] = true
    teamGame.turn = 0
    const teamCandidates = deriveDialogueCandidates({
      stage: 'play',
      game: teamGame,
      handoff: false,
      replayIndex: null,
      viewerSeat: 0,
      turnStartedAt: 123,
    })
    expect(teamCandidates).toContainEqual({
      key: 'out:2',
      groupId: 'out:2',
      seat: 0,
      event: 'teammateOut',
    })

    // 旧存档缺少 participants：自定义 3:1 四家真实队友出局仍生成台词
    const legacyCustom = createGame(createAiGameLayouts(mulberry32(9)), {
      0: 0,
      1: 0,
      2: 0,
      3: 1,
    })
    legacyCustom.eliminated[2] = true
    legacyCustom.turn = 0
    const legacyCandidates = deriveDialogueCandidates({
      stage: 'play',
      game: legacyCustom,
      handoff: false,
      replayIndex: null,
      viewerSeat: 0,
      turnStartedAt: 123,
    })
    expect(legacyCandidates).toContainEqual({
      key: 'out:2',
      groupId: 'out:2',
      seat: 0,
      event: 'teammateOut',
    })
  })

  it('求和与结算按当前视角给出公开台词，和棋不强行说胜负', () => {
    const drawGame = makeGame({ moveCount: 4 })
    const drawCandidates = deriveDialogueCandidates(
      makeInput({ game: drawGame, drawRequester: 2 }),
    )
    expect(drawCandidates).toContainEqual({
      key: 'draw:2:4',
      groupId: 'draw:2:4',
      seat: 2,
      event: 'drawRequest',
    })

    const ended = makeGame({ moveCount: 8, winner: 0 })
    const win = deriveDialogueCandidates(
      makeInput({ stage: 'end', game: ended, viewerSeat: 2 }),
    )
    expect(win.at(-1)).toEqual({
      key: 'end:0:2:8',
      groupId: 'end',
      seat: 2,
      event: 'win',
    })
    const lose = deriveDialogueCandidates(
      makeInput({ stage: 'end', game: ended, viewerSeat: 1 }),
    )
    expect(lose.at(-1)).toEqual({
      key: 'end:0:1:8',
      groupId: 'end',
      seat: 1,
      event: 'lose',
    })
    const draw = deriveDialogueCandidates(
      makeInput({ stage: 'end', game: makeGame({ winner: 'draw' }), viewerSeat: 0 }),
    )
    expect(draw.some((item) => item.event === 'win' || item.event === 'lose')).toBe(false)

    const customTeams: Record<Seat, Team> = { 0: 0, 1: 0, 2: 1, 3: 1 }
    const custom = deriveDialogueCandidates(
      makeInput({
        stage: 'end',
        game: makeGame({ winner: 1, teams: customTeams }),
        viewerSeat: 2,
      }),
    )
    expect(custom.at(-1)?.event).toBe('win')
  })
})

describe('角色台词文本', () => {
  it('四名角色每个事件都有多条短句，且不会提及隐藏棋种', () => {
    const hiddenWords = ['工兵', '地雷', '炸弹', '司令', '军长', '师长', '旅长', '团长']
    const seats: Seat[] = [0, 1, 2, 3]
    seats.forEach((seat) => {
      EVENTS.forEach((event) => {
        const lines = DIALOGUES[seat][event]
        expect(lines.length).toBeGreaterThanOrEqual(2)
        lines.forEach((line) => {
          expect(line.length).toBeGreaterThan(0)
          hiddenWords.forEach((word) => expect(line).not.toContain(word))
        })
      })
    })
  })

  it('同一角色同一事件连续抽取不会重复上一句', () => {
    const seats: Seat[] = [0, 1, 2, 3]
    seats.forEach((seat) => {
      const first = pickDialogue(seat, 'capture', 'seed-1')
      const lines = DIALOGUES[seat].capture
      let repeated = first
      for (let index = 0; index < 20; index += 1) {
        const next = pickDialogue(seat, 'capture', `seed-${index}`, repeated)
        expect(next).not.toBe(repeated)
        repeated = next
      }
      expect(lines).toContain(first)
    })
  })
})