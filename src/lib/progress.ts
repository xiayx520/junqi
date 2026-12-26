import {
  BADGE_ITEMS,
  EMPTY_EQUIP,
  FRAME_ITEMS,
  SEATS,
  UNLOCK_ITEMS,
  findUnlockItem,
  isUnlockId,
  type BadgeId,
  type EquipState,
  type FrameId,
  type ProgressCounters,
  type ProgressMetric,
  type UnlockId,
  type UnlockItem,
  type UnlockSlot,
} from '../content/unlocks'
import { teamOf } from '../game/pieces'
import type { GameState, MoveRecord, Seat, Team } from '../game/types'

export interface PlayerProgress {
  counters: ProgressCounters
  unlocked: UnlockId[]
  equipped: Record<Seat, EquipState>
}

export interface MatchProgressInput {
  viewerSeat: Seat | null
  winner: Team | 'draw' | null
  timeline: Pick<GameState, 'record'>[]
  teams?: Record<Seat, Team>
}

export interface MatchProgressResult {
  progress: PlayerProgress
  newlyUnlocked: UnlockId[]
}

export interface ProgressHint {
  current: number
  target: number
  unlocked: boolean
  ratio: number
}

export const emptyCounters = (): ProgressCounters => ({ games: 0, wins: 0, captures: 0, flags: 0 })

export const emptyEquipped = (): Record<Seat, EquipState> => ({
  0: { ...EMPTY_EQUIP },
  1: { ...EMPTY_EQUIP },
  2: { ...EMPTY_EQUIP },
  3: { ...EMPTY_EQUIP },
})

export const emptyProgress = (): PlayerProgress => ({
  counters: emptyCounters(),
  unlocked: [],
  equipped: emptyEquipped(),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nonNegativeInt = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

export const normalizeProgress = (raw: unknown): PlayerProgress => {
  const base = emptyProgress()
  if (!isRecord(raw)) return base

  const rawCounters = isRecord(raw.counters) ? raw.counters : {}
  base.counters = {
    games: nonNegativeInt(rawCounters.games),
    wins: nonNegativeInt(rawCounters.wins),
    captures: nonNegativeInt(rawCounters.captures),
    flags: nonNegativeInt(rawCounters.flags),
  }

  const rawUnlocked = Array.isArray(raw.unlocked) ? raw.unlocked : []
  base.unlocked = [...new Set(rawUnlocked.filter(isUnlockId))]

  const rawEquipped = isRecord(raw.equipped) ? raw.equipped : {}
  const unlockedSet = new Set(base.unlocked)
  const equipped = emptyEquipped()
  SEATS.forEach((seat) => {
    const rawSeat = rawEquipped[String(seat)]
    if (!isRecord(rawSeat)) return
    const frame = rawSeat.frame
    const badge = rawSeat.badge
    if (
      typeof frame === 'string' &&
      unlockedSet.has(frame as UnlockId) &&
      FRAME_ITEMS.some((item) => item.id === frame)
    ) {
      equipped[seat].frame = frame as FrameId
    }
    if (
      typeof badge === 'string' &&
      unlockedSet.has(badge as UnlockId) &&
      BADGE_ITEMS.some((item) => item.id === badge)
    ) {
      equipped[seat].badge = badge as BadgeId
    }
  })
  base.equipped = equipped
  return base
}

export const progressHintFor = (progress: PlayerProgress, item: UnlockItem): ProgressHint => {
  const current = progress.counters[item.metric as ProgressMetric]
  const unlocked = progress.unlocked.includes(item.id) || current >= item.threshold
  return {
    current: Math.min(current, item.threshold),
    target: item.threshold,
    unlocked,
    ratio: item.threshold > 0 ? Math.min(1, current / item.threshold) : 1,
  }
}

export const evaluateUnlocks = (progress: PlayerProgress): UnlockId[] => {
  const unlocked = new Set(progress.unlocked)
  return UNLOCK_ITEMS.filter((item) => {
    if (unlocked.has(item.id)) return false
    return progress.counters[item.metric] >= item.threshold
  }).map((item) => item.id)
}

const uniqueRecords = (timeline: Pick<GameState, 'record'>[]): MoveRecord[] => {
  const seen = new Set<number>()
  const records: MoveRecord[] = []
  timeline.forEach((state) => {
    const record = state.record
    if (!record || seen.has(record.index)) return
    seen.add(record.index)
    records.push(record)
  })
  return records
}

// 一局结束后只调用一次：累计完成局数、胜场、当前视角阵营的有效吃子与夺旗数。
export const recordMatchProgress = (
  progress: PlayerProgress,
  input: MatchProgressInput,
): MatchProgressResult => {
  if (input.winner === null || input.viewerSeat === null) {
    return { progress, newlyUnlocked: [] }
  }

  const viewerSeat = input.viewerSeat
  const viewerTeam = input.teams?.[viewerSeat] ?? teamOf(viewerSeat)
  const teamOfSeat = (seat: Seat) => input.teams?.[seat] ?? teamOf(seat)
  const myRecords = uniqueRecords(input.timeline).filter(
    (record) => teamOfSeat(record.seat) === viewerTeam,
  )
  const captures = myRecords.filter(
    (record) => record.outcome === 'attackerWins' || record.outcome === 'flagCaptured',
  ).length
  const flags = myRecords.filter((record) => record.outcome === 'flagCaptured').length

  const next: PlayerProgress = {
    ...progress,
    counters: {
      games: progress.counters.games + 1,
      wins:
        progress.counters.wins +
        (input.winner !== 'draw' && viewerTeam === input.winner ? 1 : 0),
      captures: progress.counters.captures + captures,
      flags: progress.counters.flags + flags,
    },
  }
  const newlyUnlocked = evaluateUnlocks(next)
  if (newlyUnlocked.length > 0) {
    next.unlocked = [...next.unlocked, ...newlyUnlocked]
  }
  return { progress: next, newlyUnlocked }
}

export const equipProgressItem = (
  progress: PlayerProgress,
  seat: Seat,
  slot: UnlockSlot,
  id: UnlockId | null,
): PlayerProgress => {
  const current = progress.equipped[seat][slot]
  if (id === null) {
    if (current === null) return progress
    return {
      ...progress,
      equipped: {
        ...progress.equipped,
        [seat]: { ...progress.equipped[seat], [slot]: null },
      },
    }
  }
  const item = findUnlockItem(id)
  if (!item || item.slot !== slot || !progress.unlocked.includes(id)) return progress
  if (current === id) return progress
  return {
    ...progress,
    equipped: {
      ...progress.equipped,
      [seat]: { ...progress.equipped[seat], [slot]: id },
    },
  }
}

export const equippedItemFor = (
  progress: PlayerProgress,
  seat: Seat,
  slot: UnlockSlot,
): UnlockItem | null => {
  const id = progress.equipped[seat][slot]
  return id ? findUnlockItem(id) ?? null : null
}