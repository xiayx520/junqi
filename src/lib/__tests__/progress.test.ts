import { describe, expect, it } from 'vitest'
import { UNLOCK_ITEMS } from '../../content/unlocks'
import {
  emptyProgress,
  equipProgressItem,
  evaluateUnlocks,
  normalizeProgress,
  progressHintFor,
  recordMatchProgress,
} from '../progress'
import type { GameState, MoveRecord } from '../../game/types'

const moveState = (record: MoveRecord): Pick<GameState, 'record'> => ({ record })

const makeRecord = (overrides: Partial<MoveRecord>): MoveRecord => ({
  index: 1,
  seat: 0,
  from: 'a',
  to: 'b',
  pieceType: 'companyCommander',
  pieceId: 'p1',
  capturedType: 'platoonCommander',
  capturedOwner: 2,
  outcome: 'attackerWins',
  commanderDown: false,
  ...overrides,
})

describe('本地收藏进度', () => {
  it('空进度计数为零、未解锁任何物品、四名角色都未装备', () => {
    const progress = emptyProgress()
    expect(progress.counters).toEqual({ games: 0, wins: 0, captures: 0, flags: 0 })
    expect(progress.unlocked).toEqual([])
    expect(progress.equipped).toEqual({
      0: { frame: null, badge: null },
      1: { frame: null, badge: null },
      2: { frame: null, badge: null },
      3: { frame: null, badge: null },
    })
  })

  it('按当前视角阵营累计完成局数、胜场、有效吃子与夺旗，重复步号不重复计数', () => {
    const timeline = [
      moveState(makeRecord({ index: 1, seat: 0, outcome: 'attackerWins' })),
      moveState(makeRecord({ index: 1, seat: 0, outcome: 'attackerWins' })),
      moveState(makeRecord({ index: 2, seat: 2, outcome: 'attackerWins' })),
      moveState(makeRecord({ index: 3, seat: 1, outcome: 'flagCaptured' })),
      moveState(makeRecord({ index: 4, seat: 0, outcome: 'flagCaptured' })),
      moveState(makeRecord({ index: 5, seat: 0, outcome: 'defenderWins' })),
      moveState(makeRecord({ index: 6, seat: 2, outcome: 'bothDie' })),
      moveState(makeRecord({ index: 7, seat: 0, outcome: 'attackerWins' })),
      moveState(makeRecord({ index: 8, seat: 2, outcome: 'attackerWins' })),
    ]
    const result = recordMatchProgress(emptyProgress(), {
      viewerSeat: 0,
      winner: 0,
      timeline,
    })
    expect(result.progress.counters).toEqual({
      games: 1,
      wins: 1,
      captures: 5,
      flags: 1,
    })
    expect(result.newlyUnlocked).toEqual(['badge-rookie', 'badge-capture', 'badge-flag', 'frame-bronze'])
  })

  it('和棋只累计完成局数，不增加胜场；失败不计胜场', () => {
    const draw = recordMatchProgress(emptyProgress(), {
      viewerSeat: 1,
      winner: 'draw',
      timeline: [],
    })
    expect(draw.progress.counters).toEqual({ games: 1, wins: 0, captures: 0, flags: 0 })
    expect(draw.newlyUnlocked).toEqual(['badge-rookie'])

    const lose = recordMatchProgress(emptyProgress(), {
      viewerSeat: 0,
      winner: 1,
      timeline: [],
    })
    expect(lose.progress.counters.games).toBe(1)
    expect(lose.progress.counters.wins).toBe(0)
    expect(lose.newlyUnlocked).not.toContain('frame-bronze')
  })

  it('无视角或无胜者时原样返回，不产生进度变化', () => {
    const progress = emptyProgress()
    expect(
      recordMatchProgress(progress, { viewerSeat: null, winner: 0, timeline: [] }).progress,
    ).toBe(progress)
    expect(
      recordMatchProgress(progress, { viewerSeat: 0, winner: null, timeline: [] }).progress,
    ).toBe(progress)
  })

  it('达到阈值后只解锁一次，已解锁项不会重复出现在新解锁列表', () => {
    const progress = emptyProgress()
    progress.counters.games = 9
    const result = recordMatchProgress(progress, {
      viewerSeat: 0,
      winner: 0,
      timeline: [],
    })
    expect(result.progress.counters.games).toBe(10)
    expect(result.newlyUnlocked).toEqual([
      'badge-rookie',
      'badge-veteran',
      'frame-bronze',
    ])
    const again = evaluateUnlocks(result.progress)
    expect(again).toEqual([])
  })

  it('自定义阵营归属按 teams 计算', () => {
    const progress = emptyProgress()
    const result = recordMatchProgress(progress, {
      viewerSeat: 2,
      winner: 1,
      timeline: [moveState(makeRecord({ index: 1, seat: 1, outcome: 'attackerWins' }))],
      teams: { 0: 0, 1: 0, 2: 1, 3: 1 },
    })
    expect(result.progress.counters.wins).toBe(1)
    expect(result.progress.counters.captures).toBe(0)
  })

  it('已解锁物品才能装备，槽位必须匹配，可卸下并独立保存到对应角色', () => {
    const progress = emptyProgress()
    expect(equipProgressItem(progress, 0, 'frame', 'frame-bronze')).toBe(progress)
    progress.unlocked = ['frame-bronze', 'badge-rookie']
    const wrongSlot = equipProgressItem(progress, 0, 'badge', 'frame-bronze')
    expect(wrongSlot).toBe(progress)

    const equipped = equipProgressItem(progress, 0, 'frame', 'frame-bronze')
    expect(equipped.equipped[0].frame).toBe('frame-bronze')
    expect(equipped.equipped[1].frame).toBeNull()
    const withBadge = equipProgressItem(equipped, 0, 'badge', 'badge-rookie')
    expect(withBadge.equipped[0]).toEqual({
      frame: 'frame-bronze',
      badge: 'badge-rookie',
    })
    const unequipped = equipProgressItem(withBadge, 0, 'frame', null)
    expect(unequipped.equipped[0].frame).toBeNull()
    expect(unequipped.equipped[0].badge).toBe('badge-rookie')
    expect(equipProgressItem(unequipped, 0, 'badge', 'badge-rookie')).toBe(unequipped)
  })

  it('normalizeProgress 过滤非法计数、未知物品与未解锁装备', () => {
    const normalized = normalizeProgress({
      counters: { games: 3.8, wins: -2, captures: 'x', flags: 1 },
      unlocked: ['frame-bronze', 'badge-rookie', 'unknown', 'frame-bronze'],
      equipped: {
        0: { frame: 'frame-bronze', badge: 'badge-rookie' },
        1: { frame: 'frame-gold', badge: 'badge-flag' },
        2: 'bad',
      },
    })
    expect(normalized.counters).toEqual({ games: 3, wins: 0, captures: 0, flags: 1 })
    expect(normalized.unlocked).toEqual(['frame-bronze', 'badge-rookie'])
    expect(normalized.equipped[0]).toEqual({
      frame: 'frame-bronze',
      badge: 'badge-rookie',
    })
    expect(normalized.equipped[1]).toEqual({ frame: null, badge: null })
    expect(normalized.equipped[3]).toEqual({ frame: null, badge: null })
    expect(normalizeProgress(null)).toEqual(emptyProgress())
  })

  it('进度提示给出当前值、目标值与比例，且目录只包含徽章与边框', () => {
    const progress = emptyProgress()
    progress.counters.wins = 2
    const frameSilver = UNLOCK_ITEMS.find((item) => item.id === 'frame-silver')
    expect(frameSilver).toBeDefined()
    const hint = progressHintFor(progress, frameSilver!)
    expect(hint).toMatchObject({ current: 2, target: 3, unlocked: false })
    expect(hint.ratio).toBeCloseTo(2 / 3)
    expect(UNLOCK_ITEMS.every((item) => item.slot === 'frame' || item.slot === 'badge')).toBe(true)
  })
})