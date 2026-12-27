import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../lib/storage'
import {
  applyVisualSettingsToDocument,
  clampUiScale,
  pieceFontSizePx,
} from '../applyVisualSettings'
import { getTheme, normalizeThemeId, THEMES } from '../themes'

const createFakeRoot = () => {
  const properties = new Map<string, string>()
  const dataset: Record<string, string> = {}
  const root = {
    dataset,
    style: {
      setProperty: (name: string, value: string) => {
        properties.set(name, value)
      },
    },
  }
  return { root: root as unknown as HTMLElement, dataset, properties }
}

describe('主题注册与视觉设置应用', () => {
  it('注册四套主题，未知主题回退 classic', () => {
    expect(THEMES.map((theme) => theme.id)).toEqual([
      'classic',
      'fieldHQ',
      'chibiAcademy',
      'inkLegion',
    ])
    expect(getTheme('classic')).toMatchObject({ name: '经典军旅', available: true })
    expect(getTheme('fieldHQ')).toMatchObject({ name: '野战指挥所', available: true })
    expect(getTheme('chibiAcademy')).toMatchObject({ name: 'Q 版军校', available: true })
    expect(getTheme('inkLegion')).toMatchObject({ name: '水墨军阵', available: true })
    expect(normalizeThemeId('fieldHQ')).toBe('fieldHQ')
    expect(normalizeThemeId('chibiAcademy')).toBe('chibiAcademy')
    expect(normalizeThemeId('inkLegion')).toBe('inkLegion')
    expect(normalizeThemeId('unknown')).toBe('classic')
    expect(normalizeThemeId(null)).toBe('classic')
  })

  it('界面缩放收敛到 90%-115%，棋子字号映射为像素值', () => {
    expect(clampUiScale(0.5)).toBe(0.9)
    expect(clampUiScale(1.15)).toBe(1.15)
    expect(clampUiScale(1.3)).toBe(1.15)
    expect(clampUiScale(Number.NaN)).toBe(1)
    expect(pieceFontSizePx('small')).toBe('16px')
    expect(pieceFontSizePx('medium')).toBe('19px')
    expect(pieceFontSizePx('large')).toBe('21px')
  })

  it('视觉设置统一写入根节点 data 属性与 CSS 变量', () => {
    const { root, dataset, properties } = createFakeRoot()
    applyVisualSettingsToDocument(
      {
        ...DEFAULT_SETTINGS,
        theme: 'fieldHQ',
        pieceSkin: 'classic',
        materialTexture: false,
        colorBlindAssist: true,
        animationLevel: 'reduced',
        lowPerformanceMode: true,
        highContrast: true,
        uiScale: 1.1,
        pieceFontSize: 'large',
      },
      root,
    )
    expect(dataset).toEqual({
      theme: 'fieldHQ',
      pieceSkin: 'classic',
      materialTexture: 'false',
      colorblind: 'true',
      animation: 'reduced',
      lowPerformance: 'true',
      highContrast: 'true',
    })
    expect(properties.get('--ui-scale')).toBe('1.10')
    expect(properties.get('--piece-font-size')).toBe('21px')
  })
})