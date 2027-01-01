import { PIECE_DEFS } from '../game/pieces.ts'
import { fromRelativeLayout, validateLayout, type RelativeLayout } from '../game/setup.ts'
import type { PieceType, Seat } from '../game/types.ts'
import { normalizeTimestamp, truncateGrapheme } from './text'

export const LAYOUT_LIBRARY_LIMIT = 30
export const LAYOUT_NAME_MAX_LENGTH = 20

export interface SavedLayout {
  id: string
  name: string
  seat: Seat
  createdAt: number
  updatedAt: number
  lastUsedAt: number
  cells: RelativeLayout
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const validPieceTypes = new Set<string>(Object.keys(PIECE_DEFS))
const validSeat = (value: unknown): value is Seat =>
  value === 0 || value === 1 || value === 2 || value === 3

const validTimestamp = (value: unknown): number | null => normalizeTimestamp(value)

const normalizeName = (value: unknown, fallback: string): string => {
  const text =
    typeof value === 'string' ? truncateGrapheme(value.trim(), LAYOUT_NAME_MAX_LENGTH) : ''
  return text || fallback
}

const normalizeCells = (raw: unknown): RelativeLayout | null => {
  if (!isRecord(raw)) return null
  const cells: RelativeLayout = {}
  for (const [key, value] of Object.entries(raw)) {
    const match = /^([0-5])-([0-4])$/.exec(key)
    if (!match || typeof value !== 'string' || !validPieceTypes.has(value)) continue
    cells[key] = value as PieceType
  }
  return Object.keys(cells).length > 0 ? cells : null
}

// 兼容旧版布局库：缺少 updatedAt / lastUsedAt 时补齐，非法条目直接过滤
export const normalizeSavedLayouts = (raw: unknown, now = Date.now()): SavedLayout[] => {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: SavedLayout[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    if (typeof item.id !== 'string' || !item.id.trim() || seen.has(item.id)) continue
    if (!validSeat(item.seat)) continue
    const cells = normalizeCells(item.cells)
    if (!cells) continue
    if (validateLayout(item.seat, fromRelativeLayout(item.seat, cells)).length > 0) continue
    const createdAtRaw = validTimestamp(item.createdAt)
    const updatedAtRaw = validTimestamp(item.updatedAt)
    const createdAt = createdAtRaw ?? updatedAtRaw ?? now
    const updatedAt = updatedAtRaw ?? createdAt
    const lastUsedAt = validTimestamp(item.lastUsedAt) ?? 0
    seen.add(item.id)
    result.push({
      id: item.id,
      name: normalizeName(item.name, '未命名布局'),
      seat: item.seat,
      createdAt,
      updatedAt,
      lastUsedAt,
      cells,
    })
  }
  return result.slice(0, LAYOUT_LIBRARY_LIMIT)
}

// 最近使用时间降序；未使用过的布局保持原有顺序（稳定排序）
export const sortLayoutsByRecent = (layouts: SavedLayout[]): SavedLayout[] =>
  [...layouts].sort((a, b) => b.lastUsedAt - a.lastUsedAt)

export const nextLayoutId = (layouts: SavedLayout[], seat: Seat, now: number): string => {
  const used = new Set(layouts.map((item) => item.id))
  const base = `${now.toString(36)}-${seat}`
  if (!used.has(base)) return base
  let suffix = 2
  while (used.has(`${base}-${suffix}`)) suffix += 1
  return `${base}-${suffix}`
}

export const createSavedLayoutEntry = (
  layouts: SavedLayout[],
  seat: Seat,
  name: string,
  cells: RelativeLayout,
  now: number,
): SavedLayout => ({
  id: nextLayoutId(layouts, seat, now),
  name: normalizeName(name, '未命名布局'),
  seat,
  createdAt: now,
  updatedAt: now,
  lastUsedAt: 0,
  cells: { ...cells },
})

export const renameSavedLayoutEntry = (
  layouts: SavedLayout[],
  id: string,
  name: string,
): SavedLayout[] => {
  const trimmed = truncateGrapheme(name.trim(), LAYOUT_NAME_MAX_LENGTH)
  if (!trimmed) return layouts
  let changed = false
  const next = layouts.map((item) => {
    if (item.id !== id || item.name === trimmed) return item
    changed = true
    return { ...item, name: trimmed }
  })
  return changed ? next.slice(0, LAYOUT_LIBRARY_LIMIT) : layouts
}

export const overwriteSavedLayoutEntry = (
  layouts: SavedLayout[],
  id: string,
  seat: Seat,
  cells: RelativeLayout,
  now: number,
): SavedLayout[] => {
  let changed = false
  const next = layouts.map((item) => {
    if (item.id !== id) return item
    changed = true
    return {
      ...item,
      seat,
      cells: { ...cells },
      updatedAt: now,
    }
  })
  return changed ? next : layouts
}

export const touchSavedLayoutUsage = (
  layouts: SavedLayout[],
  id: string,
  now: number,
): SavedLayout[] => {
  let changed = false
  const touched = layouts.map((item) => {
    if (item.id !== id) return item
    changed = true
    return { ...item, lastUsedAt: now }
  })
  return changed ? sortLayoutsByRecent(touched) : layouts
}