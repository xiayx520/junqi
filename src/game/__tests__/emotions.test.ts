import { describe, expect, it } from 'vitest'
import { createAiGameLayouts } from '../aiLayout'
import { deriveSeatEmotions, type SeatEmotionInput } from '../emotions'
import { createGame } from '../engine'
import { isParticipantSeat } from '../relations'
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
  pieceType: 'engineer',
  pieceId: 'p1',
  capturedType: 'mine',
  capturedOwner: 2,
  outcome: 'attackerWins',
  commanderDown: false,
  ...overrides,
})

const makeInput = (overrides: Partial<SeatEmotionInput> = {}): SeatEmotionInput => ({
  stage: 'play',
  game: makeGame(),
  handoff: null,
  replayIndex: null,
  viewerSeat: 0,
  visibility: 'open',
  ...overrides,
})

describe('角色情绪推导', () => {
  it('布阵、空闲与非当前回合保持常态', () => {
    expect(deriveSeatEmotions(makeInput({ stage: 'setup' }))[0].emotion).toBe('idle')
    const play = deriveSeatEmotions(makeInput({ game: makeGame({ turn: 0 }) }))
    expect(play[0].emotion).toBe('thinking')
    expect(play[1].emotion).toBe('idle')
    expect(play[2].emotion).toBe('idle')
    expect(play[3].emotion).toBe('idle')
  })

  it('交接幕布和复盘期间不显示思考', () => {
    const handoff = deriveSeatEmotions(
      makeInput({ game: makeGame({ turn: 0 }), handoff: { seat: 0, kind: 'play' } }),
    )
    expect(handoff[0].emotion).toBe('idle')
    const replayPlay = deriveSeatEmotions(
      makeInput({ game: makeGame({ turn: 0 }), replayIndex: 0 }),
    )
    expect(replayPlay[0].emotion).toBe('idle')
    const replayEnd = deriveSeatEmotions(
      makeInput({
        stage: 'end',
        game: makeGame({ winner: 0 }),
        replayIndex: 0,
      }),
    )
    expect(Object.values(replayEnd).every((seat) => seat.emotion === 'idle')).toBe(true)
  })

  it('结算按默认阵营或自定义阵营给出胜利 / 失败', () => {
    const finished = deriveSeatEmotions(
      makeInput({ stage: 'end', game: makeGame({ winner: 0 }) }),
    )
    expect(finished[0].emotion).toBe('victory')
    expect(finished[1].emotion).toBe('defeat')
    expect(finished[2].emotion).toBe('victory')
    expect(finished[3].emotion).toBe('defeat')

    const customTeams: Record<Seat, Team> = { 0: 0, 1: 0, 2: 1, 3: 1 }
    const custom = deriveSeatEmotions(
      makeInput({
        stage: 'end',
        game: makeGame({ winner: 1, teams: customTeams }),
        teams: customTeams,
      }),
    )
    expect(custom[0].emotion).toBe('defeat')
    expect(custom[1].emotion).toBe('defeat')
    expect(custom[2].emotion).toBe('victory')
    expect(custom[3].emotion).toBe('victory')
  })

  it('和棋或没有胜者时结算统一常态', () => {
    const draw = deriveSeatEmotions(
      makeInput({ stage: 'end', game: makeGame({ winner: 'draw' }) }),
    )
    expect(Object.values(draw).every((seat) => seat.emotion === 'idle')).toBe(true)
    const noWinner = deriveSeatEmotions(makeInput({ stage: 'end', game: makeGame() }))
    expect(Object.values(noWinner).every((seat) => seat.emotion === 'idle')).toBe(true)
  })

  it('亮旗或同队队友出局进入紧张，且优先级高于思考', () => {
    const revealed = deriveSeatEmotions(
      makeInput({
        game: makeGame({
          turn: 0,
          revealedFlags: { ...off, 0: true },
        }),
      }),
    )
    expect(revealed[0].emotion).toBe('tense')
    expect(revealed[0].baseEmotion).toBe('tense')

    const teammateOut = deriveSeatEmotions(
      makeInput({
        game: makeGame({
          eliminated: { ...off, 0: true },
        }),
      }),
    )
    expect(teammateOut[2].emotion).toBe('tense')
    expect(teammateOut[1].emotion).toBe('idle')
    expect(teammateOut[3].emotion).toBe('idle')

    const customTeams: Record<Seat, Team> = { 0: 0, 1: 0, 2: 1, 3: 1 }
    const customTeammateOut = deriveSeatEmotions(
      makeInput({
        game: makeGame({ eliminated: { ...off, 1: true }, teams: customTeams }),
        teams: customTeams,
      }),
    )
    expect(customTeammateOut[0].emotion).toBe('tense')
    expect(customTeammateOut[2].emotion).toBe('idle')
  })

  it('结算胜负优先于紧张状态', () => {
    const ended = deriveSeatEmotions(
      makeInput({
        stage: 'end',
        game: makeGame({
          winner: 0,
          revealedFlags: { ...off, 0: true },
          eliminated: { ...off, 2: true },
        }),
      }),
    )
    expect(ended[0].emotion).toBe('victory')
    expect(ended[2].emotion).toBe('victory')
    expect(ended[1].emotion).toBe('defeat')
  })

  it('全明模式下公开可见的有效吃子触发短暂得意并记录 proudKey', () => {
    const record = makeRecord()
    const emotions = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record }),
        lastMoveRecord: record,
      }),
    )
    expect(emotions[0].emotion).toBe('proud')
    expect(emotions[0].proudKey).toContain('proud-1-0')
    expect(emotions[0].baseEmotion).toBe('idle')
    expect(emotions[1].emotion).toBe('thinking')
  })

  it('得意优先于思考，但回落基础情绪仍为思考', () => {
    const record = makeRecord({ seat: 0 })
    const emotions = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 0, record }),
        lastMoveRecord: record,
      }),
    )
    expect(emotions[0].emotion).toBe('proud')
    expect(emotions[0].baseEmotion).toBe('thinking')
  })

  it('普通移动、同归于尽与进攻失利不触发得意', () => {
    for (const outcome of ['move', 'bothDie', 'defenderWins'] as const) {
      const record = makeRecord({ outcome })
      const emotions = deriveSeatEmotions(
        makeInput({
          game: makeGame({ turn: 1, record }),
          lastMoveRecord: record,
        }),
      )
      expect(emotions[0].emotion).toBe('idle')
      expect(emotions[0].proudKey).toBeNull()
    }
  })

  it('暗棋下吃掉隐藏棋种不触发得意，也不泄露任何情绪差异', () => {
    const hiddenMine = makeRecord({ capturedType: 'mine', capturedOwner: 2 })
    const hiddenCommander = makeRecord({ capturedType: 'commander', capturedOwner: 2 })
    const darkMine = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record: hiddenMine }),
        visibility: 'dark',
        viewerSeat: 0,
        lastMoveRecord: hiddenMine,
      }),
    )
    const darkCommander = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record: hiddenCommander }),
        visibility: 'dark',
        viewerSeat: 0,
        lastMoveRecord: hiddenCommander,
      }),
    )
    expect(darkMine[0].emotion).toBe('idle')
    expect(darkMine[0].proudKey).toBeNull()
    expect(darkCommander[0].emotion).toBe('idle')
    expect(darkCommander[0].proudKey).toBeNull()
  })

  it('暗棋下敌方隐藏进攻方吃我方棋子也不触发得意', () => {
    const record = makeRecord({
      seat: 1,
      pieceType: 'engineer',
      capturedType: 'mine',
      capturedOwner: 0,
    })
    const emotions = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 0, record }),
        visibility: 'dark',
        viewerSeat: 0,
        lastMoveRecord: record,
      }),
    )
    expect(emotions[1].emotion).toBe('idle')
    expect(emotions[1].proudKey).toBeNull()
  })

  it('双明与全明模式下双方可见的吃子触发得意', () => {
    const open = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record: makeRecord() }),
        visibility: 'open',
        viewerSeat: 0,
      }),
    )
    expect(open[0].emotion).toBe('proud')

    const partner = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record: makeRecord({ seat: 0, capturedOwner: 2 }) }),
        visibility: 'partner',
        viewerSeat: 0,
      }),
    )
    expect(partner[0].emotion).toBe('proud')
  })

  it('明棋下夺旗结果可触发得意（若尚未进入结算）', () => {
    const record = makeRecord({
      outcome: 'flagCaptured',
      capturedType: 'flag',
      capturedOwner: 2,
    })
    const emotions = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record }),
        lastMoveRecord: record,
      }),
    )
    expect(emotions[0].emotion).toBe('proud')
    expect(emotions[0].proudKey).toContain('flagCaptured')
  })

  it('联机旁观 publicOnly 与交接期间不触发得意', () => {
    const record = makeRecord()
    const spectator = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record }),
        viewerSeat: null,
        visibility: 'dark',
        publicOnly: true,
        lastMoveRecord: record,
      }),
    )
    expect(spectator[0].emotion).toBe('idle')

    const handoff = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record }),
        handoff: { seat: 1, kind: 'play' },
        lastMoveRecord: record,
      }),
    )
    expect(handoff[0].emotion).toBe('idle')
  })

  it('对位双人局空位不算出局队友，真实 2v2 队友出局仍进入紧张', () => {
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
    ] as Array<[Seat, Seat]>) {
      const game = duelState(first, second)
      const emotions = deriveSeatEmotions({
        stage: 'play',
        game,
        handoff: null,
        replayIndex: null,
        viewerSeat: first,
        visibility: 'dark',
      })
      expect({ first, second, emotion: emotions[first].baseEmotion }).toEqual({
        first,
        second,
        emotion: 'thinking',
      })
    }

    // 显式参赛座位表路径：空位同样不计入出局队友
    const explicit = duelState(0, 2)
    explicit.participants = { 0: true, 1: false, 2: true, 3: false }
    expect(
      deriveSeatEmotions({
        stage: 'play',
        game: explicit,
        handoff: null,
        replayIndex: null,
        viewerSeat: 0,
        visibility: 'dark',
      })[0].baseEmotion,
    ).toBe('thinking')

    // 对照：真实 2v2 一名队友出局仍应进入紧张
    const teamGame = createGame(createAiGameLayouts(mulberry32(5)), {
      0: 0,
      1: 1,
      2: 0,
      3: 1,
    })
    teamGame.eliminated[2] = true
    teamGame.turn = 0
    const teamEmotions = deriveSeatEmotions({
      stage: 'play',
      game: teamGame,
      handoff: null,
      replayIndex: null,
      viewerSeat: 0,
      visibility: 'dark',
    })
    expect(teamEmotions[0].baseEmotion).toBe('tense')
  })

  it('旧存档缺少参赛座位表时，3:1 阵营已淘汰的真实参赛者不被误判为空位', () => {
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
    for (const first of [0, 1, 2, 3] as Seat[]) {
      for (const second of [0, 1, 2, 3] as Seat[]) {
        if (first === second) continue
        if ((first + 2) % 4 !== second) continue
        const game = duelState(first, second)
        game.eliminated[first] = true
        expect(
          isParticipantSeat(first, { eliminated: game.eliminated, teams: game.teams }),
          `${first}v${second}`,
        ).toBe(true)
      }
    }

    // 双人局首家（大阵营对位参赛者）淘汰后，两个非对位空位不能被当成参赛者
    const legacyDuel = createGame(createAiGameLayouts(mulberry32(5)), {
      0: 0,
      1: 0,
      2: 1,
      3: 0,
    })
    legacyDuel.eliminated[1] = true
    legacyDuel.eliminated[3] = true
    legacyDuel.eliminated[0] = true
    expect(isParticipantSeat(1, { eliminated: legacyDuel.eliminated, teams: legacyDuel.teams })).toBe(false)
    expect(isParticipantSeat(3, { eliminated: legacyDuel.eliminated, teams: legacyDuel.teams })).toBe(false)
    expect(isParticipantSeat(0, { eliminated: legacyDuel.eliminated, teams: legacyDuel.teams })).toBe(true)

    const custom = createGame(createAiGameLayouts(mulberry32(9)), {
      0: 0,
      1: 0,
      2: 0,
      3: 1,
    })
    custom.eliminated[1] = true
    custom.eliminated[2] = true
    custom.turn = 0
    expect(isParticipantSeat(1, { eliminated: custom.eliminated, teams: custom.teams })).toBe(true)
    expect(isParticipantSeat(2, { eliminated: custom.eliminated, teams: custom.teams })).toBe(true)
    expect(
      deriveSeatEmotions({
        stage: 'play',
        game: custom,
        handoff: null,
        replayIndex: null,
        viewerSeat: 0,
        visibility: 'dark',
      })[0].baseEmotion,
    ).toBe('tense')
  })

  it('lastMoveRecord 显式传 null 或只属于其他座位时不触发得意', () => {
    const record = makeRecord({ seat: 0 })
    const suppressed = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record }),
        lastMoveRecord: null,
      }),
    )
    expect(suppressed[0].emotion).toBe('idle')
    expect(suppressed[0].proudKey).toBeNull()

    const otherSeat = deriveSeatEmotions(
      makeInput({
        game: makeGame({ turn: 1, record: makeRecord({ seat: 2, capturedOwner: 1 }) }),
        viewerSeat: 0,
      }),
    )
    expect(otherSeat[2].emotion).toBe('proud')
    expect(otherSeat[0].emotion).toBe('idle')
  })
})