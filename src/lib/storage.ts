import type { PlayerProfile, Seat, Settings } from '../game/types'
import type { RelativeLayout } from '../game/setup'

const SETTINGS_KEY = 'junqi.settings.v1'
const PROFILES_KEY = 'junqi.profiles.v1'
const LAYOUTS_KEY = 'junqi.layouts.v1'

export const DEFAULT_SETTINGS: Settings = {
  mode: 'hotseat',
  visibility: 'open',
  wordMode: 'two',
  sound: true,
  autoRotate: true,
  aiDifficulty: 'heuristic',
  aiTimeBudgetMs: 800,
}

export const DEFAULT_PLAYERS: PlayerProfile[] = [
  { seat: 0, name: '青衫客', score: 0, games: 0, wins: 0, avatar: 0 },
  { seat: 1, name: '沙鸥', score: 0, games: 0, wins: 0, avatar: 1 },
  { seat: 2, name: '北辰', score: 0, games: 0, wins: 0, avatar: 2 },
  { seat: 3, name: '听雨', score: 0, games: 0, wins: 0, avatar: 3 },
]

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

const writeJson = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 忽略存储失败（隐私模式等）
  }
}

export const loadSettings = (): Settings => ({
  ...DEFAULT_SETTINGS,
  ...readJson<Partial<Settings>>(SETTINGS_KEY, {}),
})

export const saveSettings = (settings: Settings) => writeJson(SETTINGS_KEY, settings)

export const loadProfiles = (): PlayerProfile[] => {
  const saved = readJson<PlayerProfile[]>(PROFILES_KEY, [])
  return DEFAULT_PLAYERS.map((base) => {
    const found = saved.find((item) => item.seat === base.seat)
    return found ? { ...base, ...found } : { ...base }
  })
}

export const saveProfiles = (profiles: PlayerProfile[]) => writeJson(PROFILES_KEY, profiles)

export const resetProfiles = (): PlayerProfile[] => {
  const fresh = DEFAULT_PLAYERS.map((item) => ({ ...item }))
  saveProfiles(fresh)
  return fresh
}

export interface SavedLayout {
  id: string
  name: string
  seat: Seat
  createdAt: number
  cells: RelativeLayout
}

export const loadSavedLayouts = (): SavedLayout[] =>
  readJson<SavedLayout[]>(LAYOUTS_KEY, [])

export const saveSavedLayouts = (layouts: SavedLayout[]) => writeJson(LAYOUTS_KEY, layouts)

export const downloadJson = (filename: string, value: unknown) => {
  const blob = new Blob([JSON.stringify(value, null, 2)], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export const readFileJson = async (file: File): Promise<unknown> => {
  const text = await file.text()
  return JSON.parse(text)
}
