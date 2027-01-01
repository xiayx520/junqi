/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = (rel: string) => fileURLToPath(new URL(rel, import.meta.url))

describe('R1C-09 布阵编辑辅助缺少「随机布阵」UI 入口', () => {
  it('至少有一个界面组件应调用 store 的 randomizeSetup 动作', () => {
    const files = [
      root('../../App.tsx'),
      ...readdirSync(root('../../components'))
        .filter((name) => name.endsWith('.tsx') || name.endsWith('.ts'))
        .map((name) => root(`../../components/${name}`)),
    ]
    const callers = files.filter((file) => {
      const src = readFileSync(file, 'utf8')
      return /\brandomizeSetup\b/.test(src)
    })
    expect(callers.length).toBeGreaterThan(0)
  })
})
