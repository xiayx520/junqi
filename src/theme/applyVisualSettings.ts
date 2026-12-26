import type {
  AnimationLevel,
  PieceFontSize,
  PieceSkinId,
  Settings,
  ThemeId,
} from '../game/types'
import { getTheme } from './themes'

export const UI_SCALE_MIN = 0.9
export const UI_SCALE_MAX = 1.15

export const PIECE_FONT_SIZES: Record<PieceFontSize, string> = {
  small: '16px',
  medium: '19px',
  large: '21px',
}

export type AppliedVisualSettings = Pick<
  Settings,
  | 'theme'
  | 'pieceSkin'
  | 'materialTexture'
  | 'colorBlindAssist'
  | 'animationLevel'
  | 'lowPerformanceMode'
  | 'highContrast'
  | 'uiScale'
  | 'pieceFontSize'
>

export const pieceFontSizePx = (size: PieceFontSize): string => PIECE_FONT_SIZES[size]

export const clampUiScale = (value: number): number => {
  if (!Number.isFinite(value)) return 1
  return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, value))
}

// 单一入口：所有视觉设置都写到 html 根节点，组件只消费 CSS 变量 / data 属性
export const applyVisualSettingsToDocument = (
  settings: AppliedVisualSettings,
  root: HTMLElement = document.documentElement,
) => {
  const theme: ThemeId = getTheme(settings.theme).id
  const pieceSkin: PieceSkinId = settings.pieceSkin === 'classic' ? 'classic' : 'theme'
  const animationLevel: AnimationLevel = settings.animationLevel === 'reduced' ? 'reduced' : 'full'
  const uiScale = clampUiScale(settings.uiScale)

  root.dataset.theme = theme
  root.dataset.pieceSkin = pieceSkin
  root.dataset.materialTexture = settings.materialTexture ? 'true' : 'false'
  root.dataset.colorblind = settings.colorBlindAssist ? 'true' : 'false'
  root.dataset.animation = animationLevel
  root.dataset.lowPerformance = settings.lowPerformanceMode ? 'true' : 'false'
  root.dataset.highContrast = settings.highContrast ? 'true' : 'false'
  root.style.setProperty('--ui-scale', uiScale.toFixed(2))
  root.style.setProperty('--piece-font-size', pieceFontSizePx(settings.pieceFontSize))
}