import type { ThemeId } from '../game/types'
import type { PieceSkinDefinition, ThemeDefinition } from './types'

export const DEFAULT_THEME_ID: ThemeId = 'classic'

const CLASSIC_SKINS: PieceSkinDefinition[] = [
  {
    id: 'theme',
    name: '跟随主题',
    description: '使用当前主题配套的棋子边框、材质与高光。',
  },
  {
    id: 'classic',
    name: '经典棋面',
    description: '保留当前经典棋面，后续主题只替换棋盘与面板外观。',
  },
]

// 主题注册表：后续新增主题只需追加完整条目，并拥有对应的 data-theme CSS 作用域
export const THEMES: ThemeDefinition[] = [
  {
    id: 'classic',
    name: '经典军旅',
    description: '当前军绿色棋盘、暖金描边与角色立绘，默认保持原有视觉基线。',
    palette: ['#6aa528', '#2a74b4', '#cd6c1d', '#8547b0', '#e3bd6a'],
    available: true,
    skins: CLASSIC_SKINS,
  },
]

export const getTheme = (id: ThemeId | string | null | undefined): ThemeDefinition =>
  THEMES.find((theme) => theme.id === id && theme.available) ?? THEMES[0]

export const normalizeThemeId = (raw: unknown): ThemeId =>
  getTheme(typeof raw === 'string' ? raw : null).id

export const getPieceSkinOptions = (themeId: ThemeId): PieceSkinDefinition[] =>
  getTheme(themeId).skins