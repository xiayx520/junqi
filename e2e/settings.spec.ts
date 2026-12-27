import { expect, test, type Page } from '@playwright/test'

async function openVisualSettings(page: Page) {
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: '视觉与体验' }).click()
}

async function completeHotseatSetup(page: Page) {
  for (let seat = 0; seat < 4; seat += 1) {
    await page.getByRole('button', { name: '完成调度' }).click()
    if (seat < 3) {
      await expect(page.locator('.handoff')).toBeVisible()
      await page.getByRole('button', { name: '我已准备好' }).click()
    }
  }
  const ready = page.getByRole('button', { name: '我已准备好' })
  if (await ready.isVisible().catch(() => false)) await ready.click()
  await expect(page.locator('.mode-chip', { hasText: '本地四人' })).toBeVisible()
}

async function storedSettings(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('junqi.settings.v2') ?? '{}'))
}

async function horizontalOverflowReport(page: Page) {
  return page.evaluate(() => {
    const modal = document.querySelector('.modal')
    if (!modal) return ['missing-modal']
    const rect = modal.getBoundingClientRect()
    const hits: string[] = []
    for (const element of document.querySelectorAll(
      '.modal-body button, .modal-body input, .modal-body .theme-card, .modal-body .range-row, .modal-body .settings-field',
    )) {
      const box = element.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      if (box.left < rect.left - 1 || box.right > rect.right + 1) {
        hits.push(`${element.tagName}.${element.className} [${Math.round(box.left)},${Math.round(box.right)}]`)
      }
    }
    return hits
  })
}

test('视觉与体验设置即时生效、持久化且不改变棋盘几何', async ({ page }) => {
  await page.goto('/')
  const boardBefore = await page.locator('.scene').boundingBox()
  const titleBefore = await page
    .locator('.game-title')
    .evaluate((element) => parseFloat(getComputedStyle(element).fontSize))
  expect(boardBefore).not.toBeNull()
  expect(titleBefore).toBeCloseTo(19, 1)

  await openVisualSettings(page)
  await expect(page.locator('.modal')).toHaveClass(/modal-wide/)
  await expect(page.locator('.theme-card[data-theme-id="classic"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.locator('.theme-card[data-theme-id="classic"]')).toContainText('经典军旅')
  await expect(page.locator('.theme-card[data-theme-id="fieldHQ"]')).toContainText('野战指挥所')
  await expect(page.locator('.theme-card[data-theme-id="chibiAcademy"]')).toContainText('Q 版军校')
  await expect(page.locator('.theme-card[data-theme-id="inkLegion"]')).toContainText('水墨军阵')
  await expect(page.locator('.theme-palette span')).toHaveCount(20)

  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'classic')
  await expect(html).toHaveAttribute('data-piece-skin', 'theme')
  await expect(html).toHaveAttribute('data-material-texture', 'true')
  await expect(html).toHaveAttribute('data-high-contrast', 'false')

  await page.getByRole('button', { name: '材质纹理', exact: true }).click()
  await expect(html).toHaveAttribute('data-material-texture', 'false')

  await page.getByRole('button', { name: '高对比度' }).click()
  await expect(html).toHaveAttribute('data-high-contrast', 'true')
  await expect
    .poll(() =>
      page
        .locator('.player-card')
        .first()
        .evaluate((element) => getComputedStyle(element).borderColor),
    )
    .toBe('rgb(242, 220, 142)')

  await page.locator('input[aria-label="界面缩放"]').fill('1.15')
  await expect(page.locator('.range-row').first().locator('output')).toHaveText('115%')
  const scale = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--ui-scale').trim(),
  )
  const titleAfter = await page
    .locator('.game-title')
    .evaluate((element) => parseFloat(getComputedStyle(element).fontSize))
  expect(Number(scale)).toBe(1.15)
  expect(titleAfter).toBeGreaterThan(titleBefore * 1.1)
  const boardAfter = await page.locator('.scene').boundingBox()
  expect(boardAfter).not.toBeNull()
  if (boardBefore && boardAfter) {
    expect(Math.abs(boardAfter.x - boardBefore.x)).toBeLessThan(0.5)
    expect(Math.abs(boardAfter.y - boardBefore.y)).toBeLessThan(0.5)
    expect(Math.abs(boardAfter.width - boardBefore.width)).toBeLessThan(0.5)
    expect(Math.abs(boardAfter.height - boardBefore.height)).toBeLessThan(0.5)
  }

  await page.getByRole('button', { name: '大号' }).click()
  const pieceFont = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--piece-font-size').trim(),
  )
  expect(pieceFont).toBe('21px')
  const labelFont = await page
    .locator('.piece-label')
    .first()
    .evaluate((element) => parseFloat(getComputedStyle(element).fontSize))
  expect(labelFont).toBeCloseTo(21, 1)

  await page.locator('input[aria-label="走子音量"]').fill('0.5')
  await page.locator('input[aria-label="战斗音量"]').fill('0.25')
  await page.locator('input[aria-label="倒计时音量"]').fill('0.5')
  await expect(page.locator('input[aria-label="音乐音量"]')).toHaveCount(0)
  await expect(page.locator('.volume-list .range-row')).toHaveCount(3)

  await page.getByRole('button', { name: '关闭' }).click()
  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'classic')
  await expect(html).toHaveAttribute('data-material-texture', 'false')
  await expect(html).toHaveAttribute('data-high-contrast', 'true')
  await expect
    .poll(async () =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--ui-scale').trim(),
      ),
    )
    .toBe('1.15')
  await openVisualSettings(page)
  await expect(page.getByRole('button', { name: '大号' })).toHaveClass(/active/)
  await expect(page.locator('input[aria-label="走子音量"]')).toHaveValue('0.5')
  const stored = await storedSettings(page)
  expect(stored).toMatchObject({
    theme: 'classic',
    materialTexture: false,
    highContrast: true,
    uiScale: 1.15,
    pieceFontSize: 'large',
    volumes: { move: 0.5, battle: 0.25, countdown: 0.5 },
  })
  expect(stored.volumes).not.toHaveProperty('music')
})

test('恢复默认视觉设置只重置视觉字段并保留对局设置', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'junqi.settings.v2',
      JSON.stringify({
        mode: 'ai',
        visibility: 'dark',
        wordMode: 'one',
        sound: false,
        autoRotate: false,
        aiDifficulty: 'search',
        aiTimeBudgetMs: 1600,
        colorBlindAssist: true,
        animationLevel: 'reduced',
        battleFxLevel: 'simple',
        lowPerformanceMode: true,
        battleResultCard: false,
        battleRuleHints: true,
        theme: 'classic',
        pieceSkin: 'classic',
        materialTexture: false,
        avatarAnimate: false,
        uiScale: 1.15,
        pieceFontSize: 'large',
        highContrast: true,
        volumes: { move: 0.4, battle: 0.3, countdown: 0.5 },
      }),
    )
  })
  await page.goto('/')
  await openVisualSettings(page)
  await expect(page.getByRole('button', { name: '减弱动画' })).toHaveClass(/active/)
  await expect(page.getByRole('button', { name: '经典棋面' })).toHaveClass(/active/)
  await expect(page.getByRole('button', { name: '高对比度' })).toHaveClass(/\bon\b/)

  await page.getByRole('button', { name: '恢复默认视觉设置' }).click()
  await expect(page.locator('.toast')).toContainText('视觉设置已恢复默认')

  const stored = await storedSettings(page)
  expect(stored).toMatchObject({
    mode: 'ai',
    visibility: 'dark',
    autoRotate: false,
    aiDifficulty: 'search',
    aiTimeBudgetMs: 1600,
    wordMode: 'two',
    sound: true,
    theme: 'classic',
    pieceSkin: 'theme',
    materialTexture: true,
    avatarAnimate: true,
    showMovedMarker: false,
    uiScale: 1,
    pieceFontSize: 'medium',
    highContrast: false,
    colorBlindAssist: false,
    animationLevel: 'full',
    battleFxLevel: 'full',
    lowPerformanceMode: false,
    battleResultCard: true,
    battleRuleHints: false,
    volumes: { move: 1, battle: 1, countdown: 1 },
  })
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-high-contrast', 'false')
  await expect(html).toHaveAttribute('data-colorblind', 'false')
  await expect(html).toHaveAttribute('data-animation', 'full')
  await expect(html).toHaveAttribute('data-low-performance', 'false')
  await expect(html).toHaveAttribute('data-material-texture', 'true')
  await expect(html).toHaveAttribute('data-piece-skin', 'theme')
})

test('设置页签切换在桌面端可完整滚动且内容不溢出', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '设置' }).click()
  await expect(page.getByRole('tab', { name: '对战与系统' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.getByRole('tab', { name: '视觉与体验' }).click()
  await expect(page.getByRole('tab', { name: '视觉与体验' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByRole('heading', { name: '整体主题' })).toBeVisible()

  const modal = page.locator('.modal')
  const modalBox = await modal.boundingBox()
  expect(modalBox).not.toBeNull()
  if (!modalBox) return
  expect(modalBox.y).toBeGreaterThanOrEqual(0)
  expect(modalBox.y + modalBox.height).toBeLessThanOrEqual(900)

  const bodyMetrics = await page.locator('.modal-body').evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }))
  expect(bodyMetrics.scrollHeight).toBeGreaterThan(bodyMetrics.clientHeight)
  expect(bodyMetrics.scrollWidth).toBeLessThanOrEqual(bodyMetrics.clientWidth + 1)
  expect(await horizontalOverflowReport(page)).toEqual([])

  await page.locator('.modal-body').evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  const resetButton = page.getByRole('button', { name: '恢复默认视觉设置' })
  await expect(resetButton).toBeVisible()
  const resetBox = await resetButton.boundingBox()
  expect(resetBox).not.toBeNull()
  if (resetBox) {
    expect(resetBox.y).toBeGreaterThanOrEqual(modalBox.y)
    expect(resetBox.y + resetBox.height).toBeLessThanOrEqual(modalBox.y + modalBox.height)
  }
})

test('切换主题不会中断正在进行的对局', async ({ page }) => {
  await page.goto('/')
  await completeHotseatSetup(page)
  await page.locator('button.node-hit[data-node="h0-5-2"]').click()
  await expect(page.locator('.move-marker').first()).toBeVisible()
  await expect(page.locator('.piece.selected')).toHaveCount(1)

  await openVisualSettings(page)
  await page.locator('.theme-card[data-theme-id="fieldHQ"]').click()
  await page.getByRole('button', { name: '关闭' }).click()

  await expect(page.locator('.mode-chip', { hasText: '本地四人' })).toBeVisible()
  await expect(page.locator('.move-marker').first()).toBeVisible()
  await expect(page.locator('.piece.selected')).toHaveCount(1)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'fieldHQ')
})

test.describe('移动端视觉设置页', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })

  test('设置页签与视觉控件在移动端无横向溢出且可查看底部按钮', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.scene.mobile')).toBeVisible()
    await openVisualSettings(page)

    const modal = page.locator('.modal')
    const modalBox = await modal.boundingBox()
    expect(modalBox).not.toBeNull()
    if (!modalBox) return
    expect(modalBox.x).toBeGreaterThanOrEqual(-1)
    expect(modalBox.x + modalBox.width).toBeLessThanOrEqual(391)
    expect(modalBox.y).toBeGreaterThanOrEqual(-1)
    expect(modalBox.y + modalBox.height).toBeLessThanOrEqual(845)

    await page.locator('input[aria-label="界面缩放"]').fill('1.15')
    const metrics = await page.locator('.modal-body').evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }))
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
    expect(await horizontalOverflowReport(page)).toEqual([])

    await page.locator('.modal-body').evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    const resetButton = page.getByRole('button', { name: '恢复默认视觉设置' })
    await expect(resetButton).toBeVisible()
    const resetBox = await resetButton.boundingBox()
    expect(resetBox).not.toBeNull()
    if (resetBox) {
      expect(resetBox.y + resetBox.height).toBeLessThanOrEqual(modalBox.y + modalBox.height)
    }
  })
})