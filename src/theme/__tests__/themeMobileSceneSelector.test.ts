/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const THEMES = ['fieldHQ', 'chibiAcademy', 'inkLegion'] as const

describe('R1C-08 主题移动端背景选择器写错为 .scene.mobile .scene::before', () => {
  it('三套非经典主题应使用能命中的 .scene.mobile::before 选择器', () => {
    const problems: string[] = []
    for (const theme of THEMES) {
      const css = read(`../themes/${theme}.css`)
      if (css.includes('.scene.mobile .scene::before')) {
        problems.push(`${theme}: 仍存在无法命中的 .scene.mobile .scene::before`)
      }
      if (!css.includes('.scene.mobile::before')) {
        problems.push(`${theme}: 缺少 .scene.mobile::before 移动端背景规则`)
      }
    }
    expect(problems).toEqual([])
  })
})
