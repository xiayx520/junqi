import type { Seat } from '../game/types'

export type UnlockSlot = 'frame' | 'badge'
export type ProgressMetric = 'games' | 'wins' | 'captures' | 'flags'

export type FrameId = 'frame-bronze' | 'frame-silver' | 'frame-gold'
export type BadgeId = 'badge-rookie' | 'badge-capture' | 'badge-flag' | 'badge-veteran'
export type UnlockId = FrameId | BadgeId

export interface ProgressCounters {
  games: number
  wins: number
  captures: number
  flags: number
}

export interface UnlockItem {
  id: UnlockId
  slot: UnlockSlot
  name: string
  description: string
  metric: ProgressMetric
  threshold: number
}

export interface EquipState {
  frame: FrameId | null
  badge: BadgeId | null
}

// 轻量收藏目录：只有挑战徽章与角色卡胜利边框，不包含服装、帽饰、勋章、背景或头像资产。
export const UNLOCK_ITEMS: UnlockItem[] = [
  {
    id: 'badge-rookie',
    slot: 'badge',
    name: '初阵徽章',
    description: '完成 1 局对局',
    metric: 'games',
    threshold: 1,
  },
  {
    id: 'badge-capture',
    slot: 'badge',
    name: '战功徽章',
    description: '累计有效吃子 5 次',
    metric: 'captures',
    threshold: 5,
  },
  {
    id: 'badge-flag',
    slot: 'badge',
    name: '夺旗徽章',
    description: '累计夺得军旗 1 次',
    metric: 'flags',
    threshold: 1,
  },
  {
    id: 'badge-veteran',
    slot: 'badge',
    name: '老将徽章',
    description: '累计完成 10 局',
    metric: 'games',
    threshold: 10,
  },
  {
    id: 'frame-bronze',
    slot: 'frame',
    name: '铜色凯旋框',
    description: '累计获胜 1 场',
    metric: 'wins',
    threshold: 1,
  },
  {
    id: 'frame-silver',
    slot: 'frame',
    name: '银色凯旋框',
    description: '累计获胜 3 场',
    metric: 'wins',
    threshold: 3,
  },
  {
    id: 'frame-gold',
    slot: 'frame',
    name: '金色凯旋框',
    description: '累计获胜 5 场',
    metric: 'wins',
    threshold: 5,
  },
]

export const FRAME_ITEMS = UNLOCK_ITEMS.filter((item) => item.slot === 'frame')
export const BADGE_ITEMS = UNLOCK_ITEMS.filter((item) => item.slot === 'badge')

export const EMPTY_EQUIP: EquipState = { frame: null, badge: null }

export const SEATS: Seat[] = [0, 1, 2, 3]

export const findUnlockItem = (id: string | null | undefined): UnlockItem | undefined =>
  id ? UNLOCK_ITEMS.find((item) => item.id === id) : undefined

export const isUnlockId = (value: unknown): value is UnlockId =>
  typeof value === 'string' && UNLOCK_ITEMS.some((item) => item.id === value)