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
    description: '当前军绿色棋盘、暖金描边与角色立绘；开启材质纹理后增加轻量纸张、木纹与搪瓷质感。',
    palette: ['#6aa528', '#2a74b4', '#cd6c1d', '#8547b0', '#e3bd6a'],
    available: true,
    skins: CLASSIC_SKINS,
  },
  {
    id: 'fieldHQ',
    name: '野战指挥所',
    description: '沙盘地图棋盘、铝板棋子与军用无线电面板，适合沉浸式指挥氛围。',
    palette: ['#9a8a68', '#5d6a61', '#d19a3f', '#b65435', '#d9e2e0'],
    available: true,
    skins: CLASSIC_SKINS,
  },
  {
    id: 'chibiAcademy',
    name: 'Q 版军校',
    description: '圆角棋子、明快配色、Q 版角色与轻快战斗特效，轻松娱乐的军校主题。',
    palette: ['#5ec8c8', '#ff8a5c', '#ffd166', '#79b8ff', '#ff9fc8'],
    available: true,
    skins: CLASSIC_SKINS,
  },
  {
    id: 'inkLegion',
    name: '水墨军阵',
    description: '宣纸棋盘、墨色线路、印章棋子与国画角色，呈现水墨军阵意境。',
    palette: ['#efe6d2', '#2b2a25', '#a23b2c', '#6f7b6e', '#c4a36d'],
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