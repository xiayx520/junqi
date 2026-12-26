import type {
  AnimationLevel,
  BattleFxLevel,
  PieceFontSize,
  PlayerProfile,
  Seat,
  Settings,
  VolumeSettings,
} from '../game/types'
import type { RelativeLayout } from '../game/setup'
import { normalizeThemeId } from '../theme/themes'
import { emptyProgress, normalizeProgress, type PlayerProgress } from './progress'

const SETTINGS_KEY_V2 = 'junqi.settings.v2'
const SETTINGS_KEY_V1 = 'junqi.settings.v1'
const PROFILES_KEY = 'junqi.profiles.v1'
const LAYOUTS_KEY = 'junqi.layouts.v1'
const PROGRESS_KEY = 'junqi.progress.v1'

export const DEFAULT_SETTINGS: Settings = {
  mode: 'hotseat',
  visibility: 'open',
  wordMode: 'two',
  sound: true,
  autoRotate: true,
  aiDifficulty: 'heuristic',
  aiTimeBudgetMs: 800,
  colorBlindAssist: false,
  animationLevel: 'full',
  battleFxLevel: 'full',
  lowPerformanceMode: false,
  battleResultCard: true,
  battleRuleHints: false,
  theme: 'classic',
  pieceSkin: 'theme',
  materialTexture: true,
  avatarAnimate: true,
  characterDialogue: true,
  showMovedMarker: false,
  uiScale: 1,
  pieceFontSize: 'medium',
  highContrast: false,
  volumes: { music: 1, move: 1, battle: 1, countdown: 1 },
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const clampUiScale = (value: number): number => {
  if (!Number.isFinite(value)) return 1
  return Math.round(Math.min(1.15, Math.max(0.9, value)) * 100) / 100
}

export const normalizeVolume = (value: unknown, fallback = 1): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(1, Math.max(0, value))
}

export const normalizeVolumes = (raw: unknown): VolumeSettings => {
  const fallback = DEFAULT_SETTINGS.volumes
  if (!isRecord(raw)) return { ...fallback }
  return {
    music: normalizeVolume(raw.music, fallback.music),
    move: normalizeVolume(raw.move, fallback.move),
    battle: normalizeVolume(raw.battle, fallback.battle),
    countdown: normalizeVolume(raw.countdown, fallback.countdown),
  }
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

// 合并并校验任意来源的设置对象；旧版本或损坏字段回退默认值
export const normalizeSettings = (raw: unknown): Settings => {
  if (!isRecord(raw)) return { ...DEFAULT_SETTINGS }
  const bool = (key: keyof Settings, fallback: boolean) =>
    typeof raw[key] === 'boolean' ? (raw[key] as boolean) : fallback
  const oneOf = <T extends string>(
    key: keyof Settings,
    allowed: readonly T[],
    fallback: T,
  ): T => {
    const value = raw[key]
    return typeof value === 'string' && (allowed as readonly string[]).includes(value)
      ? (value as T)
      : fallback
  }
  const budget = raw.aiTimeBudgetMs
  const uiScale =
    typeof raw.uiScale === 'number' && Number.isFinite(raw.uiScale)
      ? clampUiScale(raw.uiScale)
      : DEFAULT_SETTINGS.uiScale
  return {
    mode: oneOf('mode', ['hotseat', 'ai', 'online'] as const, DEFAULT_SETTINGS.mode),
    visibility: oneOf('visibility', ['open', 'partner', 'dark'] as const, DEFAULT_SETTINGS.visibility),
    wordMode: oneOf('wordMode', ['two', 'one'] as const, DEFAULT_SETTINGS.wordMode),
    sound: bool('sound', DEFAULT_SETTINGS.sound),
    autoRotate: bool('autoRotate', DEFAULT_SETTINGS.autoRotate),
    aiDifficulty: oneOf(
      'aiDifficulty',
      ['random', 'heuristic', 'search', 'mcts'] as const,
      DEFAULT_SETTINGS.aiDifficulty,
    ),
    aiTimeBudgetMs:
      typeof budget === 'number' && Number.isFinite(budget) && budget > 0
        ? Math.round(budget)
        : DEFAULT_SETTINGS.aiTimeBudgetMs,
    colorBlindAssist: bool('colorBlindAssist', DEFAULT_SETTINGS.colorBlindAssist),
    animationLevel: oneOf<AnimationLevel>(
      'animationLevel',
      ['full', 'reduced'] as const,
      DEFAULT_SETTINGS.animationLevel,
    ),
    battleFxLevel: oneOf<BattleFxLevel>(
      'battleFxLevel',
      ['full', 'simple'] as const,
      DEFAULT_SETTINGS.battleFxLevel,
    ),
    lowPerformanceMode: bool('lowPerformanceMode', DEFAULT_SETTINGS.lowPerformanceMode),
    battleResultCard: bool('battleResultCard', DEFAULT_SETTINGS.battleResultCard),
    battleRuleHints: bool('battleRuleHints', DEFAULT_SETTINGS.battleRuleHints),
    theme: normalizeThemeId(raw.theme),
    pieceSkin: oneOf('pieceSkin', ['theme', 'classic'] as const, DEFAULT_SETTINGS.pieceSkin),
    materialTexture: bool('materialTexture', DEFAULT_SETTINGS.materialTexture),
    avatarAnimate: bool('avatarAnimate', DEFAULT_SETTINGS.avatarAnimate),
    characterDialogue: bool('characterDialogue', DEFAULT_SETTINGS.characterDialogue),
    showMovedMarker: bool('showMovedMarker', DEFAULT_SETTINGS.showMovedMarker),
    uiScale,
    pieceFontSize: oneOf<PieceFontSize>(
      'pieceFontSize',
      ['small', 'medium', 'large'] as const,
      DEFAULT_SETTINGS.pieceFontSize,
    ),
    highContrast: bool('highContrast', DEFAULT_SETTINGS.highContrast),
    volumes: normalizeVolumes(raw.volumes),
  }
}

export const loadSettings = (): Settings => {
  const current = readJson<unknown>(SETTINGS_KEY_V2, null)
  if (isRecord(current)) return normalizeSettings(current)
  const legacy = readJson<unknown>(SETTINGS_KEY_V1, null)
  if (!isRecord(legacy)) return { ...DEFAULT_SETTINGS }
  const migrated = normalizeSettings(legacy)
  writeJson(SETTINGS_KEY_V2, migrated)
  return migrated
}

export const saveSettings = (settings: Settings) => {
  writeJson(SETTINGS_KEY_V2, normalizeSettings(settings))
}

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

export const loadProgress = (): PlayerProgress => {
  const raw = readJson<unknown>(PROGRESS_KEY, null)
  return raw === null ? emptyProgress() : normalizeProgress(raw)
}

export const saveProgress = (progress: PlayerProgress) => {
  writeJson(PROGRESS_KEY, normalizeProgress(progress))
}

export const resetProgress = (): PlayerProgress => {
  const fresh = emptyProgress()
  saveProgress(fresh)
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
