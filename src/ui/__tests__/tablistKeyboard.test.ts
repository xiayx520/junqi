/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

function extractTabs(src: string): string[] {
  return [...src.matchAll(/<button\b[\s\S]*?\n\s*>/g)]
    .map((match) => match[0])
    .filter((tag) => /role="tab"/.test(tag))
}

function expectTabKeyboardContracts(
  file: string,
  options: { tabIndex: string; panelId: string; selectCall: string },
) {
  const src = read(file)
  const tabs = extractTabs(src)
  expect(tabs.length, `${file} 应存在 role="tab" 按钮`).toBeGreaterThan(0)
  for (const tab of tabs) {
    expect(tab).toMatch(/onKeyDown=\{handleTabKeyDown\}/)
  }

  const handlerStart = src.indexOf('const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {')
  expect(handlerStart, `${file} 应定义具名 handleTabKeyDown 处理函数`).toBeGreaterThan(-1)
  const handlerEnd = src.indexOf('\n  return (', handlerStart)
  expect(handlerEnd).toBeGreaterThan(handlerStart)
  const handler = src.slice(handlerStart, handlerEnd)
  expect(handler).toContain("event.key === 'ArrowRight'")
  expect(handler).toContain("event.key === 'ArrowLeft'")
  expect(handler).toContain("event.key === 'Home'")
  expect(handler).toContain("event.key === 'End'")
  expect(handler).toMatch(/%\s*buttons\.length/)
  expect(handler).toContain('event.preventDefault()')
  expect(handler).toContain(options.selectCall)
  expect(handler).toContain('focus({ preventScroll: true })')

  expect(src).toContain(`tabIndex={${options.tabIndex}}`)
  expect(src).toContain('aria-selected=')
  expect(src).toContain('aria-controls=')
  expect(src).toContain(`id="${options.panelId}"`)
  expect(src).toContain('role="tabpanel"')
  expect(src).toContain('aria-labelledby=')
}

describe('R1C-10 角色收藏与战报筛选的 role=tab 页签键盘导航', () => {
  it('CharacterSettings 的 role=tab 按钮支持方向键切换、循环、Home/End 与 roving tabindex', () => {
    expectTabKeyboardContracts('../../components/CharacterSettings.tsx', {
      tabIndex: 'seat === item ? 0 : -1',
      panelId: 'character-panel',
      selectCall: 'setSeat(',
    })
  })

  it('StatsPanel 的筛选 role=tab 按钮支持方向键切换、循环、Home/End 与 roving tabindex', () => {
    expectTabKeyboardContracts('../../components/StatsPanel.tsx', {
      tabIndex: 'tabbableFilter === item.id ? 0 : -1',
      panelId: 'stats-log-panel',
      selectCall: 'setFilter(',
    })
  })
})
