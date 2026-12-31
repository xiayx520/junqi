// WCAG 2.x 相对亮度与对比度工具：用于在单测中静态校验主题文字 / 背景配色是否达标
// 参考：https://www.w3.org/WAI/WCAG21/understanding/contrast-minimum.html

export interface Rgb {
  r: number
  g: number
  b: number
}

const srgbChannel = (value: number): number => {
  const c = Math.min(255, Math.max(0, value)) / 255
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** 解析 #rgb / #rrggbb / rgb(r, g, b) / rgba(r, g, b, a) 为 0-255 通道；无法解析返回 null */
export function parseColor(input: string): Rgb | null {
  if (!input) return null
  const hex = input.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const body = hex[1]
    if (body.length === 3) {
      const [r, g, b] = body.split('').map((ch) => Number.parseInt(ch + ch, 16))
      return { r, g, b }
    }
    return {
      r: Number.parseInt(body.slice(0, 2), 16),
      g: Number.parseInt(body.slice(2, 4), 16),
      b: Number.parseInt(body.slice(4, 6), 16),
    }
  }
  const rgb = input
    .trim()
    .match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*[\d.]+\s*)?\)$/i)
  if (rgb) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
    }
  }
  return null
}

export function relativeLuminance(color: Rgb): number {
  return (
    0.2126 * srgbChannel(color.r) +
    0.7152 * srgbChannel(color.g) +
    0.0722 * srgbChannel(color.b)
  )
}

/** 两个颜色的 WCAG 对比度（1 - 21），与前后景顺序无关 */
export function contrastRatio(foreground: string, background: string): number {
  const fg = parseColor(foreground)
  const bg = parseColor(background)
  if (!fg || !bg) return Number.NaN
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

/** 普通正文（< 18.66px 或 < 14px 粗体）AA 阈值 4.5:1 */
export const CONTRAST_AA_NORMAL = 4.5
/** 大号文字（≥ 18.66px 粗体 / ≥ 24px 常规）AA 阈值 3:1 */
export const CONTRAST_AA_LARGE = 3
