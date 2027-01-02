import type {
  AnimationLevel,
  BattleFxLevel,
  PieceFontSize,
  PlayerProfile,
  Seat,
  Settings,
  VolumeSettings,
} from '../game/types'
import { normalizeThemeId } from '../theme/themes'
import { emptyProgress, normalizeProgress, type PlayerProgress } from './progress'
import { normalizeSavedLayouts, type SavedLayout } from './layoutLibrary'
import { normalizeDisplayName } from './text'

export type { SavedLayout } from './layoutLibrary'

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
  volumes: { move: 1, battle: 1, countdown: 1 },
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

// 部分受限环境（禁用站点数据 / 受限 iframe）访问 localStorage 本身会抛 SecurityError，
// 此处统一兜底为 null，避免 getter 异常冲出到首屏渲染。
const safeStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

const readJson = <T,>(key: string, fallback: T): T => {
  const target = safeStorage()
  if (!target) return fallback
  try {
    const raw = target.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// 返回写入是否成功：调用方据此决定是否提示保存失败 / 回滚内存状态，而不是静默假成功。
const writeJson = (key: string, value: unknown): boolean => {
  const target = safeStorage()
  if (!target) return false
  try {
    target.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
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
        ? Math.min(60_000, Math.max(50, Math.round(budget)))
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

export const saveSettings = (settings: Settings): boolean =>
  writeJson(SETTINGS_KEY_V2, normalizeSettings(settings))

const isValidSeat = (value: unknown): value is Seat =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3

const nonNegativeInt = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0

// 逐字段校验 / 回退：非数组、null 节点、对象型 name、字符串数值等损坏数据不再击穿渲染或污染统计
export const normalizeProfiles = (raw: unknown): PlayerProfile[] => {
  const saved = Array.isArray(raw) ? raw : []
  return DEFAULT_PLAYERS.map((base) => {
    const found = saved.find(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null && isValidSeat(item.seat) && item.seat === base.seat,
    )
    if (!found) return { ...base }
    const avatar =
      typeof found.avatar === 'number' &&
      Number.isInteger(found.avatar) &&
      found.avatar >= 0 &&
      found.avatar <= 3
        ? found.avatar
        : base.avatar
    return {
      seat: base.seat,
      name: normalizeDisplayName(found.name, 8, base.name),
      score: nonNegativeInt(found.score),
      games: nonNegativeInt(found.games),
      wins: nonNegativeInt(found.wins),
      avatar,
    }
  })
}

export const loadProfiles = (): PlayerProfile[] =>
  normalizeProfiles(readJson<unknown>(PROFILES_KEY, null))

export const saveProfiles = (profiles: PlayerProfile[]): boolean =>
  writeJson(PROFILES_KEY, profiles)

// 重置战绩只清零 score/games/wins，保留用户自定义昵称与头像；旧版全量恢复默认档案的行为已废弃
export const resetProfiles = (): PlayerProfile[] => {
  const fresh = loadProfiles().map((profile) => ({
    ...profile,
    score: 0,
    games: 0,
    wins: 0,
  }))
  saveProfiles(fresh)
  return fresh
}

export const loadProgress = (): PlayerProgress => {
  const raw = readJson<unknown>(PROGRESS_KEY, null)
  return raw === null ? emptyProgress() : normalizeProgress(raw)
}

export const saveProgress = (progress: PlayerProgress): boolean =>
  writeJson(PROGRESS_KEY, normalizeProgress(progress))

export const resetProgress = (): PlayerProgress => {
  const fresh = emptyProgress()
  saveProgress(fresh)
  return fresh
}

export const loadSavedLayouts = (): SavedLayout[] =>
  normalizeSavedLayouts(readJson<unknown>(LAYOUTS_KEY, []))

export const saveSavedLayouts = (layouts: SavedLayout[]): boolean =>
  writeJson(LAYOUTS_KEY, layouts)

// 导出统一返回是否成功：序列化失败（如复盘中残留无法序列化的畸形数据）不再向调用方抛异常，
// 由调用方据此给出明确失败提示（data#2）。
export const downloadJson = (filename: string, value: unknown): boolean => {
  let payload: string
  try {
    payload = JSON.stringify(value, null, 2)
  } catch {
    return false
  }
  try {
    const blob = new Blob([payload], {
      type: 'application/json;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
    return true
  } catch {
    return false
  }
}

export const readFileJson = async (file: File): Promise<unknown> => {
  const text = await file.text()
  return JSON.parse(text)
}
