import { expect, test, type Page } from '@playwright/test'

const BASE_SETTINGS = {
  mode: 'ai',
  visibility: 'open',
  wordMode: 'two',
  sound: false,
  autoRotate: false,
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

async function openWithSettings(page: Page, overrides: Record<string, unknown> = {}) {
  await page.addInitScript((settings) => {
    localStorage.setItem('junqi.settings.v2', JSON.stringify(settings))
  }, { ...BASE_SETTINGS, ...overrides })
  await page.goto('/')
}

async function startAiGame(page: Page) {
  await page.getByRole('button', { name: '完成调度' }).click()
  await expect(page.locator('.mode-chip', { hasText: '单机' })).toBeVisible()
}

async function openSettingsTab(page: Page, tab: '视觉与体验' | '角色与收藏') {
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: tab }).click()
}

async function closeSettings(page: Page) {
  await page.getByRole('button', { name: '关闭' }).click()
  await expect(page.locator('.modal')).toBeHidden()
}

async function injectCaptureRecord(
  page: Page,
  options: { seat: number; capturedOwner: number; index?: number },
) {
  await page.evaluate(async (value) => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    if (!state.game) throw new Error('当前没有进行中的对局')
    const game = structuredClone(state.game)
    const index = value.index ?? (game.record?.index ?? 0) + 1
    game.board['k2-1'] = { id: `cap-attacker-${index}`, type: 'commander', owner: value.seat }
    game.board['k2-2'] = {
      id: `cap-defender-${index}`,
      type: 'platoonCommander',
      owner: value.capturedOwner,
    }
    game.record = {
      index,
      seat: value.seat,
      from: 'k2-1',
      to: 'k2-2',
      pieceType: 'commander',
      pieceId: `cap-attacker-${index}`,
      capturedType: 'platoonCommander',
      capturedOwner: value.capturedOwner,
      outcome: 'attackerWins',
      commanderDown: false,
    }
    game.turn = 0
    game.winner = null
    game.moveCount = Math.max(game.moveCount, 1)
    game.revealedFlags = { 0: false, 1: false, 2: false, 3: false }
    game.eliminated = { 0: false, 1: false, 2: false, 3: false }
    mod.useJunqi.setState({
      stage: 'play',
      game,
      handoff: null,
      modal: 'none',
      drawRequester: null,
    })
  }, options)
}

async function bubbleGeometryReport(page: Page) {
  return page.evaluate(() => {
    const scene = document.querySelector('.scene')?.getBoundingClientRect()
    const bubbleNode = document.querySelector('.dialogue-bubble')
    if (!scene || !bubbleNode) return { missing: true }
    const bubble = bubbleNode.getBoundingClientRect()
    const cards = [...document.querySelectorAll('.player-card')].map((card) => ({
      className: card.className,
      rect: card.getBoundingClientRect(),
    }))
    const overlapsRect = (rect: DOMRect) =>
      bubble.left < rect.right - 1 &&
      bubble.right > rect.left + 1 &&
      bubble.top < rect.bottom - 1 &&
      bubble.bottom > rect.top + 1
    const overlaps = cards
      .filter(({ rect }) => overlapsRect(rect))
      .map(({ className }) => className)
    const overlapNodes = [...document.querySelectorAll('.node-hit')].filter((node) =>
      overlapsRect(node.getBoundingClientRect()),
    ).length
    const overlapPanels = [
      ...document.querySelectorAll(
        '.stats-panel, .side-actions, .step-panel, .quick-chat, .score-banner, .battle-result-card',
      ),
    ]
      .filter((panel) => {
        const rect = panel.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && overlapsRect(rect)
      })
      .map((panel) => panel.className)
    return {
      missing: false,
      withinScene:
        bubble.left >= scene.left - 1 &&
        bubble.right <= scene.right + 1 &&
        bubble.top >= scene.top - 1 &&
        bubble.bottom <= scene.bottom + 1,
      overlaps,
      overlapNodes,
      overlapPanels,
      pointerEvents: getComputedStyle(bubbleNode).pointerEvents,
    }
  })
}

test('角色与收藏页仅展示轻量徽章与边框，初始锁定并显示进度', async ({ page }) => {
  await openWithSettings(page)
  await openSettingsTab(page, '角色与收藏')
  await expect(page.locator('.character-tab')).toHaveCount(4)
  await expect(page.locator('.collection-item')).toHaveCount(9)
  await expect(page.locator('.collection-item.locked')).toHaveCount(7)
  await expect(page.locator('.collection-summary')).toContainText('完成 0 局')
  await expect(page.locator('.collection-summary')).toContainText('胜场 0')
  await expect(page.locator('.collection-item', { hasText: '初阵徽章' })).toContainText('0/1')
  await expect(page.locator('.collection-item', { hasText: '铜色凯旋框' })).toContainText('0/1')
  const itemTexts = await page
    .locator('.collection-item')
    .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
  expect(itemTexts.join(' ')).not.toMatch(/服装|帽饰|勋章|角色卡背景|Q\s*版头像/)
  const metrics = await page.evaluate(() => {
    const modal = document.querySelector('.modal')?.getBoundingClientRect()
    const body = document.querySelector('.modal-body')
    const preview = document.querySelector('.character-preview-card')?.getBoundingClientRect()
    return {
      modalOverflow:
        modal && modal.left >= -1 && modal.right <= window.innerWidth + 1 ? 0 : 1,
      bodyOverflow: body ? body.scrollWidth - body.clientWidth : 1,
      previewInsideModal:
        Boolean(modal && preview) &&
        preview!.left >= modal!.left - 1 &&
        preview!.right <= modal!.right + 1,
    }
  })
  expect(metrics).toEqual({ modalOverflow: 0, bodyOverflow: 0, previewInsideModal: true })
})

test('装备边框与徽章立即显示在角色卡并持久化', async ({ page }) => {
  await openWithSettings(page)
  await page.evaluate(() => {
    localStorage.setItem(
      'junqi.progress.v1',
      JSON.stringify({
        counters: { games: 5, wins: 5, captures: 5, flags: 1 },
        unlocked: [
          'badge-rookie',
          'badge-capture',
          'badge-flag',
          'badge-veteran',
          'frame-bronze',
          'frame-silver',
          'frame-gold',
        ],
        equipped: {
          0: { frame: null, badge: null },
          1: { frame: null, badge: null },
          2: { frame: null, badge: null },
          3: { frame: null, badge: null },
        },
      }),
    )
  })
  await page.reload()
  await openSettingsTab(page, '角色与收藏')
  await page.locator('.character-tab.seat-1').click()
  await page.locator('.collection-item', { hasText: '金色凯旋框' }).click()
  await page.locator('.collection-item', { hasText: '夺旗徽章' }).click()
  const preview = page.locator('.character-preview-card')
  await expect(preview).toHaveClass(/frame-gold/)
  await expect(preview.locator('.collect-badge')).toHaveClass(/badge-flag/)
  await expect(preview.locator('.card-frame')).toHaveCSS('border-color', 'rgb(241, 207, 107)')
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('junqi.progress.v1') ?? 'null'),
  )
  expect(saved.equipped['1']).toEqual({ frame: 'frame-gold', badge: 'badge-flag' })

  await closeSettings(page)
  await page.reload()
  await startAiGame(page)
  const card = page.locator('.player-card.seat-1')
  await expect(card).toHaveClass(/frame-gold/)
  await expect(card.locator('.collect-badge')).toHaveClass(/badge-flag/)
  await expect(card.locator('.card-frame')).toHaveCSS('border-color', 'rgb(241, 207, 107)')
  const badgeInsideCard = await card.evaluate((node) => {
    const cardRect = node.getBoundingClientRect()
    const badge = node.querySelector('.collect-badge')?.getBoundingClientRect()
    if (!badge) return false
    return (
      badge.left >= cardRect.left - 1 &&
      badge.right <= cardRect.right + 1 &&
      badge.top >= cardRect.top - 1 &&
      badge.bottom <= cardRect.bottom + 1
    )
  })
  expect(badgeInsideCard).toBe(true)
})

test('实际结算累计进度、弹出解锁提示并写入本地存储', async ({ page }) => {
  await openWithSettings(page)
  await startAiGame(page)
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    if (!state.game) throw new Error('当前没有进行中的对局')
    const game = structuredClone(state.game)
    game.winner = null
    game.moveCount = 5
    mod.useJunqi.setState({
      stage: 'play',
      game,
      handoff: null,
      modal: 'none',
      drawRequester: 0,
    })
    mod.useJunqi.getState().acceptDraw()
  })
  await expect(page.locator('.modal')).toBeVisible()
  await expect(page.locator('.toast')).toContainText('新解锁：初阵徽章')
  const result = await page.evaluate(() => {
    const progress = JSON.parse(localStorage.getItem('junqi.progress.v1') ?? 'null')
    return progress
  })
  expect(result.counters).toMatchObject({ games: 1, wins: 0, captures: 0, flags: 0 })
  expect(result.unlocked).toContain('badge-rookie')
})

test('关闭角色台词无气泡，开启时有冷却且不刷屏', async ({ page }) => {
  await openWithSettings(page)
  await startAiGame(page)
  const bubble = page.locator('.dialogue-bubble')
  await expect(bubble).toBeVisible()
  await expect(bubble).toHaveClass(/pos-0/)
  await expect(bubble.locator('.dialogue-speaker')).toHaveText('青衫客')
  const geometry = await bubbleGeometryReport(page)
  expect(geometry.missing).toBe(false)
  expect(geometry.withinScene).toBe(true)
  expect(geometry.overlaps).toEqual([])
  expect(geometry.overlapNodes).toBe(0)
  expect(geometry.overlapPanels).toEqual([])
  expect(geometry.pointerEvents).toBe('none')
  await expect(bubble).toBeHidden({ timeout: 3500 })

  await injectCaptureRecord(page, { seat: 2, capturedOwner: 1, index: 1 })
  await expect(bubble).toBeVisible()
  await expect(bubble.locator('.dialogue-speaker')).toHaveText('北辰')
  const captureGeometry = await bubbleGeometryReport(page)
  expect(captureGeometry.withinScene).toBe(true)
  expect(captureGeometry.overlaps).toEqual([])
  expect(captureGeometry.overlapNodes).toBe(0)
  expect(captureGeometry.overlapPanels).toEqual([])
  await expect(bubble).toBeHidden({ timeout: 3500 })

  await injectCaptureRecord(page, { seat: 2, capturedOwner: 1, index: 2 })
  await page.waitForTimeout(350)
  await expect(bubble).toHaveCount(0)

  // 其余两个屏幕方位的气泡也不能覆盖棋盘节点或周边面板
  await injectCaptureRecord(page, { seat: 1, capturedOwner: 0, index: 3 })
  await expect(bubble).toBeVisible()
  await expect(bubble).toHaveClass(/pos-1/)
  const leftGeometry = await bubbleGeometryReport(page)
  expect(leftGeometry.withinScene).toBe(true)
  expect(leftGeometry.overlaps).toEqual([])
  expect(leftGeometry.overlapNodes).toBe(0)
  expect(leftGeometry.overlapPanels).toEqual([])
  await expect(bubble).toBeHidden({ timeout: 3500 })

  await injectCaptureRecord(page, { seat: 3, capturedOwner: 0, index: 4 })
  await expect(bubble).toBeVisible()
  await expect(bubble).toHaveClass(/pos-3/)
  const rightGeometry = await bubbleGeometryReport(page)
  expect(rightGeometry.withinScene).toBe(true)
  expect(rightGeometry.overlaps).toEqual([])
  expect(rightGeometry.overlapNodes).toBe(0)
  expect(rightGeometry.overlapPanels).toEqual([])
  await expect(bubble).toBeHidden({ timeout: 3500 })

  await openSettingsTab(page, '视觉与体验')
  await page.getByRole('button', { name: '角色台词' }).click()
  await closeSettings(page)
  await injectCaptureRecord(page, { seat: 1, capturedOwner: 3, index: 5 })
  await page.waitForTimeout(350)
  await expect(bubble).toHaveCount(0)
})

test('重置收藏二次确认后清空进度但保留战绩', async ({ page }) => {
  await openWithSettings(page)
  await page.evaluate(() => {
    localStorage.setItem(
      'junqi.progress.v1',
      JSON.stringify({
        counters: { games: 2, wins: 1, captures: 1, flags: 0 },
        unlocked: ['badge-rookie', 'frame-bronze'],
        equipped: {
          0: { frame: 'frame-bronze', badge: 'badge-rookie' },
          1: { frame: null, badge: null },
          2: { frame: null, badge: null },
          3: { frame: null, badge: null },
        },
      }),
    )
    localStorage.setItem(
      'junqi.profiles.v1',
      JSON.stringify([
        { seat: 0, name: '青衫客', score: 66, games: 7, wins: 4, avatar: 0 },
      ]),
    )
  })
  await page.reload()
  await openSettingsTab(page, '角色与收藏')
  const resetButton = page.getByRole('button', { name: '重置本地收藏' })
  await resetButton.click()
  await expect(page.getByRole('button', { name: '再次点击确认重置收藏' })).toBeVisible()
  // 二次确认带 400ms 防双击冷却，等待冷却结束后再确认
  await page.waitForTimeout(450)
  await page.getByRole('button', { name: '再次点击确认重置收藏' }).click()
  await expect(page.locator('.collection-summary')).toContainText('完成 0 局')
  const stored = await page.evaluate(() => ({
    progress: JSON.parse(localStorage.getItem('junqi.progress.v1') ?? 'null'),
    profiles: JSON.parse(localStorage.getItem('junqi.profiles.v1') ?? 'null'),
  }))
  expect(stored.progress.counters).toMatchObject({ games: 0, wins: 0, captures: 0, flags: 0 })
  expect(stored.progress.unlocked).toEqual([])
  expect(stored.profiles[0]).toMatchObject({ score: 66, games: 7, wins: 4 })
})

test.describe('移动端收藏与台词适配', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })

  test('收藏页不横向溢出，棋盘上沿气泡不越界且不遮角色卡', async ({ page }) => {
    await openWithSettings(page)
    await openSettingsTab(page, '角色与收藏')
    const metrics = await page.evaluate(() => {
      const modal = document.querySelector('.modal')?.getBoundingClientRect()
      const body = document.querySelector('.modal-body')
      return {
        bodyOverflow: body ? body.scrollWidth - body.clientWidth : 1,
        modalWithin: Boolean(modal) && modal!.right <= window.innerWidth + 1 && modal!.left >= -1,
        tabs: document.querySelectorAll('.character-tab').length,
      }
    })
    expect(metrics).toEqual({ bodyOverflow: 0, modalWithin: true, tabs: 4 })
    await closeSettings(page)
    await startAiGame(page)
    const bubble = page.locator('.dialogue-bubble')
    await expect(bubble).toBeVisible()
    const geometry = await page.evaluate(() => {
      const bubbleNode = document.querySelector('.dialogue-bubble')
      const stage = document.querySelector('.board-stage-wrap')?.getBoundingClientRect()
      const strip = document.querySelector('.player-strip')?.getBoundingClientRect()
      if (!bubbleNode || !stage || !strip) return null
      const rect = bubbleNode.getBoundingClientRect()
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        viewportWidth: window.innerWidth,
        stageTop: stage.top,
        stripBottom: strip.bottom,
        pointerEvents: getComputedStyle(bubbleNode).pointerEvents,
      }
    })
    expect(geometry).not.toBeNull()
    expect(geometry!.left).toBeGreaterThanOrEqual(0)
    expect(geometry!.right).toBeLessThanOrEqual(geometry!.viewportWidth)
    expect(geometry!.top).toBeGreaterThanOrEqual(geometry!.stripBottom - 1)
    expect(geometry!.top).toBeGreaterThanOrEqual(geometry!.stageTop - 1)
    expect(geometry!.pointerEvents).toBe('none')
    await expect(bubble).toBeHidden({ timeout: 3500 })

    await injectCaptureRecord(page, { seat: 1, capturedOwner: 3, index: 1 })
    await expect(bubble).toBeVisible()
    await expect(bubble.locator('.dialogue-speaker')).toHaveText('沙鸥')
  })
})