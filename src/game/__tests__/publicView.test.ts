import { describe, expect, it } from 'vitest'
import { applyMove, createGame } from '../engine'
import { PIECE_DEFS } from '../pieces'
import { buildBattleResult, type BattleResultContext } from '../publicView'
import type { Board, Layout, MoveRecord, Seat, Team } from '../types'

const flagsHidden = { 0: false, 1: false, 2: false, 3: false } as Record<Seat, boolean>

const record = (overrides: Partial<MoveRecord> = {}): MoveRecord => ({
  index: 3,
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

const ctx = (overrides: Partial<BattleResultContext> = {}): BattleResultContext => ({
  viewerSeat: 0,
  visibility: 'open',
  revealedFlags: flagsHidden,
  ...overrides,
})

const boardAfter = (): Board => ({
  'h2-1-2': { id: 'def', type: 'mine', owner: 2 },
})

describe('战斗结果卡公开信息隔离', () => {
  it('普通移动不产生结果卡', () => {
    expect(buildBattleResult(record({ outcome: 'move' }), {}, ctx())).toBeNull()
  })

  it('全明模式显示双方棋种与排雷结果', () => {
    const result = buildBattleResult(record(), {}, ctx())
    expect(result).toMatchObject({
      tone: 'mine',
      title: '工兵成功排雷',
      ruleHint: '工兵可排除地雷',
      targetNode: 'h2-1-2',
    })
  })

  it('暗棋下我方工兵吃暗雷只显示「对方棋子」，不泄露地雷与排雷提示', () => {
    const result = buildBattleResult(
      record({ capturedOwner: 2 }),
      {},
      ctx({ visibility: 'dark' }),
    )
    expect(result?.title).toBe(`${PIECE_DEFS.engineer.name} 胜 对方棋子`)
    expect(result?.title).not.toContain(PIECE_DEFS.mine.name)
    expect(result?.ruleHint).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('排雷')
  })

  it('暗棋下敌方暗子吃我方地雷不泄露工兵棋种', () => {
    const result = buildBattleResult(
      record({
        seat: 1,
        pieceType: 'engineer',
        capturedType: 'mine',
        capturedOwner: 0,
        outcome: 'attackerWins',
      }),
      {},
      ctx({ visibility: 'dark', viewerSeat: 0 }),
    )
    expect(result?.title).toBe(`对方棋子 胜 ${PIECE_DEFS.mine.name}`)
    expect(result?.ruleHint).toBe('只有工兵能排除地雷')
    expect(result?.title).not.toContain(PIECE_DEFS.engineer.name)
  })

  it('双明模式对家棋子可见，可识别工兵排雷', () => {
    const teams = { 0: 0, 1: 1, 2: 0, 3: 1 } as Record<Seat, Team>
    const result = buildBattleResult(
      record({ seat: 0, capturedOwner: 2, capturedType: 'mine' }),
      {},
      ctx({ visibility: 'partner', teams }),
    )
    expect(result?.tone).toBe('mine')
    expect(result?.title).toBe('工兵成功排雷')
  })

  it('炸弹同归于尽：可见炸弹时显示炸弹名，不泄露暗子棋种', () => {
    const hidden = buildBattleResult(
      record({
        pieceType: 'bomb',
        capturedType: 'commander',
        capturedOwner: 1,
        outcome: 'bothDie',
      }),
      {},
      ctx({ visibility: 'dark' }),
    )
    expect(hidden?.title).toBe(`炸弹与对方棋子同归于尽`)
    expect(hidden?.ruleHint).toBe('炸弹与任意棋子同归于尽')
    expect(JSON.stringify(hidden)).not.toContain(PIECE_DEFS.commander.name)

    const visible = buildBattleResult(
      record({
        pieceType: 'commander',
        capturedType: 'bomb',
        capturedOwner: 1,
        outcome: 'bothDie',
      }),
      {},
      ctx(),
    )
    expect(visible?.title).toBe(`司令与炸弹同归于尽`)
    expect(visible?.tone).toBe('mutual')
  })

  it('炸弹同归于尽并炸毁军旗时提示军旗被毁，不泄露暗子棋种', () => {
    const hidden = buildBattleResult(
      record({
        pieceType: 'bomb',
        capturedType: 'flag',
        capturedOwner: 1,
        outcome: 'bothDie',
        flagDown: true,
      }),
      {},
      ctx({ visibility: 'dark' }),
    )
    expect(hidden?.title).toBe('炸弹与对方棋子同归于尽')
    expect(hidden?.detail).toBe('军旗被炸毁')
    expect(hidden?.title).not.toContain(PIECE_DEFS.flag.name)
  })

  it('暗棋下敌方暗炸弹同归于尽不暴露炸弹判断', () => {
    const result = buildBattleResult(
      record({
        seat: 1,
        pieceType: 'bomb',
        capturedType: 'commander',
        capturedOwner: 0,
        outcome: 'bothDie',
      }),
      {},
      ctx({ visibility: 'dark' }),
    )
    expect(result?.title).toBe(`对方棋子与司令同归于尽`)
    expect(result?.ruleHint).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('炸弹')
  })

  it('防守方获胜从走子后的棋盘读取防守方棋种', () => {
    const result = buildBattleResult(
      record({
        pieceType: 'companyCommander',
        capturedType: null,
        capturedOwner: null,
        outcome: 'defenderWins',
      }),
      boardAfter(),
      ctx(),
    )
    expect(result?.tone).toBe('attackerLose')
    expect(result?.title).toBe(`${PIECE_DEFS.mine.name} 胜 ${PIECE_DEFS.companyCommander.name}`)
    expect(result?.ruleHint).toBe('只有工兵能排除地雷')

    const hiddenDefender = buildBattleResult(
      record({
        pieceType: 'companyCommander',
        capturedType: null,
        capturedOwner: null,
        outcome: 'defenderWins',
      }),
      boardAfter(),
      ctx({ visibility: 'dark' }),
    )
    expect(hiddenDefender?.title).toBe(`对方棋子 胜 ${PIECE_DEFS.companyCommander.name}`)
    expect(hiddenDefender?.ruleHint).toBeUndefined()
  })

  it('防守方信息缺失时退回「对方棋子」', () => {
    const result = buildBattleResult(
      record({
        pieceType: 'companyCommander',
        capturedType: null,
        capturedOwner: null,
        outcome: 'defenderWins',
      }),
      {},
      ctx({ visibility: 'dark' }),
    )
    expect(result?.title).toBe(`对方棋子 胜 ${PIECE_DEFS.companyCommander.name}`)
  })

  it('夺旗结果同样遵守暗子可见性，并按是否终局选择提示文案', () => {
    const own = buildBattleResult(
      record({ capturedType: 'flag', capturedOwner: 2, outcome: 'flagCaptured' }),
      {},
      ctx({ visibility: 'dark' }),
    )
    expect(own?.tone).toBe('flag')
    expect(own?.title).toBe(`${PIECE_DEFS.engineer.name} 夺得军旗`)
    expect(own?.ruleHint).toBe('夺得军旗即获胜')

    const duelTeams = { 0: 0, 1: 0, 2: 1, 3: 0 } as Record<Seat, Team>
    const duelTerminal = buildBattleResult(
      record({ capturedType: 'flag', capturedOwner: 2, outcome: 'flagCaptured' }),
      {},
      ctx({
        visibility: 'dark',
        teams: duelTeams,
        eliminated: { 0: false, 1: true, 2: true, 3: true },
      }),
    )
    expect(duelTerminal?.ruleHint).toBe('夺得军旗即获胜')

    const teamTeams = { 0: 0, 1: 1, 2: 0, 3: 1 } as Record<Seat, Team>
    const teamOngoing = buildBattleResult(
      record({ capturedType: 'flag', capturedOwner: 1, outcome: 'flagCaptured' }),
      {},
      ctx({
        visibility: 'dark',
        teams: teamTeams,
        eliminated: { 0: false, 1: true, 2: false, 3: false },
        participants: { 0: true, 1: true, 2: true, 3: true },
      }),
    )
    expect(teamOngoing?.ruleHint).toBe('夺得军旗，淘汰该玩家')

    const teamTerminal = buildBattleResult(
      record({ capturedType: 'flag', capturedOwner: 1, outcome: 'flagCaptured' }),
      {},
      ctx({
        visibility: 'dark',
        teams: teamTeams,
        eliminated: { 0: false, 1: true, 2: false, 3: true },
        participants: { 0: true, 1: true, 2: true, 3: true },
      }),
    )
    expect(teamTerminal?.ruleHint).toBe('夺得军旗即获胜')

    const enemy = buildBattleResult(
      record({
        seat: 1,
        pieceType: 'engineer',
        capturedType: 'flag',
        capturedOwner: 0,
        outcome: 'flagCaptured',
      }),
      {},
      ctx({ visibility: 'dark' }),
    )
    expect(enemy?.title).toBe('对方棋子 夺得军旗')
    expect(JSON.stringify(enemy)).not.toContain(PIECE_DEFS.engineer.name)
  })

  it('2v2 单旗被夺且队友存活时提示淘汰该玩家而非即获胜', () => {
    const layouts: Record<Seat, Layout> = { 0: {}, 1: {}, 2: {}, 3: {} }
    layouts[0]['h0-4-0'] = 'engineer'
    layouts[1]['h1-4-0'] = 'flag'
    layouts[1]['h1-0-0'] = 'commander'
    layouts[3]['h3-0-0'] = 'commander'
    const game = createGame(layouts, { 0: 0, 1: 1, 2: 0, 3: 1 })
    const res = applyMove(game, { from: 'h0-4-0', to: 'h1-4-0' })
    expect(res.record.outcome).toBe('flagCaptured')
    expect(res.state.eliminated[1]).toBe(true)
    expect(res.state.winner).toBeNull()
    const battle = buildBattleResult(res.record, res.state.board, {
      viewerSeat: 0,
      visibility: 'open',
      revealedFlags: res.state.revealedFlags,
      eliminated: res.state.eliminated,
      teams: res.state.teams,
      participants: res.state.participants,
    })
    expect(battle?.ruleHint).toBe('夺得军旗，淘汰该玩家')
  })

  it('联机旁观 publicOnly 只展示公开信息', () => {
    const result = buildBattleResult(
      record(),
      {},
      ctx({ viewerSeat: null, visibility: 'dark', publicOnly: true }),
    )
    expect(result?.title).toBe('对方棋子 胜 对方棋子')
    expect(JSON.stringify(result)).not.toContain(PIECE_DEFS.engineer.name)
    expect(JSON.stringify(result)).not.toContain(PIECE_DEFS.mine.name)
  })

  it('司令阵亡附加公开提示', () => {
    const result = buildBattleResult(
      record({ commanderDown: true, outcome: 'attackerWins' }),
      {},
      ctx(),
    )
    expect(result?.detail).toBe('司令阵亡，军旗公开')
  })
})