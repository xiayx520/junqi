import { describe, expect, it } from 'vitest'
import { CONTRAST_AA_LARGE, CONTRAST_AA_NORMAL, contrastRatio } from '../../ui/contrast'

// 静态校验各主题在样式中固定使用的文字 / 背景配色是否达到 WCAG AA。
// 背景取渐变下端 / 卡片底色等偏保守（对比度更低）的代表色；阈值 4.5 为普通正文，3 为大号粗体。
const CASES: Array<[string, string, string, number]> = [
  // Q 版军校默认主题（非高对比）
  ['chibi top-btn 文字', '#34657c', '#fffdf4', CONTRAST_AA_NORMAL],
  ['chibi top-btn 文字（渐变下端）', '#34657c', '#ffe9bd', CONTRAST_AA_NORMAL],
  ['chibi btn-orange', '#fff8ec', '#b45a18', CONTRAST_AA_NORMAL],
  ['chibi btn-orange（渐变下端）', '#fff8ec', '#8a3d0e', CONTRAST_AA_NORMAL],
  ['chibi btn-green', '#0f3d2e', '#b7ecd8', CONTRAST_AA_NORMAL],
  ['chibi btn-green（渐变下端）', '#0f3d2e', '#74d3b3', CONTRAST_AA_NORMAL],
  ['chibi setup-player', '#1d5f80', '#fffdf6', CONTRAST_AA_NORMAL],
  ['chibi setup-hint', '#416777', '#fff6e3', CONTRAST_AA_NORMAL],
  ['chibi setup-valid good', '#1c6b35', '#dff3cf', CONTRAST_AA_NORMAL],
  ['chibi setup-valid bad', '#b3321f', '#fbe1d8', CONTRAST_AA_NORMAL],
  ['chibi pause-chip', '#6b3b0c', '#fff0b8', CONTRAST_AA_NORMAL],
  ['chibi pause-chip（渐变下端）', '#6b3b0c', '#ffd77e', CONTRAST_AA_NORMAL],
  ['chibi 弹窗标题（大号粗体）', '#fffbe6', '#1c5476', CONTRAST_AA_LARGE],
  ['chibi 弹窗副标题', '#e2f8ff', '#1c5476', CONTRAST_AA_NORMAL],
  ['chibi 设置小节标题', '#fff6b8', '#1c5476', CONTRAST_AA_NORMAL],
  ['chibi 导入说明', '#e6f8ff', '#1c5476', CONTRAST_AA_NORMAL],
  ['chibi 主题卡描述', '#e6f8ff', '#1c5476', CONTRAST_AA_NORMAL],
  ['chibi 开关文字', '#f0fcff', '#16323f', CONTRAST_AA_NORMAL],
  // 经典主题
  ['classic btn-orange', '#fff6d6', '#9a4e0f', CONTRAST_AA_NORMAL],
  ['classic btn-orange（渐变中段）', '#fff6d6', '#7f3c09', CONTRAST_AA_NORMAL],
  ['classic btn-orange（渐变下端）', '#fff6d6', '#602a04', CONTRAST_AA_NORMAL],
  ['classic 弹窗副标题', '#d2dbae', '#4e5f2d', CONTRAST_AA_NORMAL],
  ['classic 导入说明', '#c2d19a', '#394820', CONTRAST_AA_NORMAL],
  ['classic 主题卡描述', '#d6e2b4', '#4d5c2a', CONTRAST_AA_NORMAL],
  ['classic 布阵提示', '#c2d19a', '#394820', CONTRAST_AA_NORMAL],
  ['classic 布阵玩家名', '#d6f2ff', '#3d4a24', CONTRAST_AA_NORMAL],
  ['classic 布阵状态 good', '#cfe0a0', '#576131', CONTRAST_AA_NORMAL],
]

describe('主题配色 WCAG AA 对比度', () => {
  it.each(CASES)('%s: 文字 %s on 背景 %s ≥ %s', (_name, fg, bg, threshold) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(threshold)
  })
})
