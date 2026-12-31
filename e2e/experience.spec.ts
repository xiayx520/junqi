import { expect, test, type Page } from '@playwright/test'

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

async function clickNode(page: Page, nodeId: string) {
  const hit = page.locator(`button.node-hit[data-node="${nodeId}"]`)
  await expect(hit).toBeVisible()
  await hit.click()
}

async function movePiece(page: Page, from: string, to: string) {
  await clickNode(page, from)
  await expect(page.locator('.move-marker').first()).toBeVisible()
  await clickNode(page, to)
}

// 热座全明模式下的确定性吃子路线：四家各进中央一步，随后下家进攻上家
async function playDeterministicCapture(page: Page) {
  await movePiece(page, 'h0-5-2', 'k2-1')
  await movePiece(page, 'h1-5-2', 'k1-2')
  await movePiece(page, 'h2-5-2', 'k0-1')
  await movePiece(page, 'h3-5-2', 'k1-0')
  await movePiece(page, 'k2-1', 'k2-2')
  await movePiece(page, 'k1-2', 'k2-2')
}

function visibleOverlapReport(card: Element, selectors: string) {
  const cardRect = card.getBoundingClientRect()
  const hits: string[] = []
  for (const part of selectors.split(',')) {
    for (const node of document.querySelectorAll(part.trim())) {
      if (node === card || node.contains(card)) continue
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      const rect = node.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      const overlap =
        cardRect.left < rect.right &&
        cardRect.right > rect.left &&
        cardRect.top < rect.bottom &&
        cardRect.bottom > rect.top
      if (overlap) {
        hits.push(
          `${part.trim()} ${node.className || node.tagName} [${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.right)},${Math.round(rect.bottom)}]`,
        )
      }
    }
  }
  return { card: [cardRect.left, cardRect.top, cardRect.right, cardRect.bottom], hits }
}

test('体验设置持久化、色弱辅助与减动效生效，并保留原有落点与路径提示', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: '视觉与体验' }).click()
  await page.getByRole('button', { name: '减弱动画' }).click()
  await page.getByRole('button', { name: '简化特效' }).click()
  await page.getByRole('button', { name: '色弱辅助' }).click()
  await page.getByRole('button', { name: '规则原因提示' }).click()
  await page.getByRole('button', { name: '低性能模式' }).click()

  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-animation', 'reduced')
  await expect(html).toHaveAttribute('data-colorblind', 'true')
  await expect(html).toHaveAttribute('data-low-performance', 'true')

  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('junqi.settings.v2') ?? '{}'),
  )
  expect(stored).toMatchObject({
    animationLevel: 'reduced',
    battleFxLevel: 'simple',
    colorBlindAssist: true,
    battleRuleHints: true,
    lowPerformanceMode: true,
  })

  await page.getByRole('button', { name: '关闭' }).click()
  await page.reload()
  await expect(html).toHaveAttribute('data-animation', 'reduced')
  await expect(html).toHaveAttribute('data-colorblind', 'true')
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: '视觉与体验' }).click()
  await expect(page.getByRole('button', { name: '减弱动画' })).toHaveClass(/active/)
  await expect(page.getByRole('button', { name: '色弱辅助' })).toHaveClass(/\bon\b/)
  await page.getByRole('button', { name: '关闭' }).click()

  await completeHotseatSetup(page)

  await expect(page.locator('.player-card .relation-tag')).toHaveCount(4)
  await expect(page.locator('.player-card .relation-tag', { hasText: '我方' })).toHaveCount(1)
  await expect(page.locator('.player-card .relation-tag', { hasText: '队友' })).toHaveCount(1)
  await expect(page.locator('.player-card .relation-tag', { hasText: '敌方' })).toHaveCount(2)
  await expect(page.locator('.player-card .seat-shape')).toHaveCount(4)
  await expect(page.locator('.alliance-emblem')).toHaveCount(4)
  await expect(page.locator('.player-card.seat-0 .alliance-emblem')).toBeVisible()
  await expect(page.locator('.player-card.seat-0 .alliance-emblem')).toHaveClass(/team-0/)
  await expect(page.locator('.player-card.seat-2 .alliance-emblem')).toHaveClass(/team-0/)
  await expect(page.locator('.player-card.seat-1 .alliance-emblem')).toHaveClass(/team-1/)
  await expect.poll(() => page.locator('.piece-seat-shape').count()).toBeGreaterThan(0)

  const animationName = await page
    .locator('.player-card.active')
    .evaluate((element) => getComputedStyle(element).animationName)
  expect(animationName).toBe('none')
  const beforeDisplay = await page.evaluate(() =>
    getComputedStyle(document.querySelector('.scene') as Element, '::before').display,
  )
  expect(beforeDisplay).toBe('none')

  const arrow = page.locator('.acting-arrow')
  await expect(arrow).toBeVisible()
  const arrowReport = await arrow.evaluate((element) => {
    const arrowRect = element.getBoundingClientRect()
    const hits: string[] = []
    for (const node of document.querySelectorAll('.player-card, .topbar')) {
      if (node.contains(element)) continue
      const rect = node.getBoundingClientRect()
      if (
        arrowRect.left < rect.right &&
        arrowRect.right > rect.left &&
        arrowRect.top < rect.bottom &&
        arrowRect.bottom > rect.top
      ) {
        hits.push(node.className)
      }
    }
    return hits
  })
  expect(arrowReport).toEqual([])

  await clickNode(page, 'h0-5-2')
  await expect(page.locator('.move-marker').first()).toBeVisible()
  await clickNode(page, 'k2-1')
  await expect(page.locator('.path-arrow').first()).toBeVisible()
  await expect(page.locator('.piece.last-move-settled')).toHaveCount(1, { timeout: 2000 })
})

test('设置弹窗内容较长时可在视口内滚动查看完整战绩', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'junqi.settings.v2',
      JSON.stringify({
        mode: 'ai',
        visibility: 'dark',
        wordMode: 'two',
        sound: true,
        autoRotate: true,
        aiDifficulty: 'mcts',
        aiTimeBudgetMs: 1600,
        colorBlindAssist: false,
        animationLevel: 'full',
        battleFxLevel: 'full',
        lowPerformanceMode: false,
        battleResultCard: true,
        battleRuleHints: false,
      }),
    )
  })
  await page.goto('/')
  await page.getByRole('button', { name: '设置' }).click()

  const modal = page.locator('.modal')
  const modalBox = await modal.boundingBox()
  expect(modalBox).not.toBeNull()
  if (!modalBox) return
  expect(modalBox.y).toBeGreaterThanOrEqual(0)
  expect(modalBox.y + modalBox.height).toBeLessThanOrEqual(900)

  const body = page.locator('.modal-body')
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  const stats = page.locator('.settings-section', { hasText: '重置全部战绩' })
  await expect(stats).toBeVisible()
  await expect(stats.locator('.stat-chip')).toHaveCount(4)
  await expect(stats.getByRole('button', { name: '重置全部战绩' })).toBeVisible()
  const statsBox = await stats.boundingBox()
  expect(statsBox).not.toBeNull()
  if (!statsBox) return
  expect(statsBox.y).toBeGreaterThanOrEqual(modalBox.y)
  expect(statsBox.y + statsBox.height).toBeLessThanOrEqual(modalBox.y + modalBox.height)
})

test('桌面端战斗结果卡短暂显示且不遮挡现有界面', async ({ page }) => {
  await page.goto('/')
  await completeHotseatSetup(page)
  await playDeterministicCapture(page)

  const card = page.locator('.battle-result-card')
  await expect(card).toBeVisible()
  await expect(card).toContainText(/胜|同归于尽/)

  const report = await card.evaluate(
    visibleOverlapReport,
    '.topbar, .score-banner, .player-card, .piece, .move-marker, .stats-panel, .side-actions, .step-panel',
  )
  expect(report.hits).toEqual([])

  await expect(card).toBeHidden({ timeout: 3500 })
  await expect(page.locator('.path-arrow').first()).toBeVisible()

  await page.locator('.quick-chat-toggle').click()
  const chatPanel = page.locator('.quick-chat-panel')
  await expect(chatPanel).toBeVisible()
  const chatReport = await chatPanel.evaluate(
    visibleOverlapReport,
    '.topbar, .score-banner, .player-card, .stats-panel, .side-actions, .step-panel',
  )
  expect(chatReport.hits).toEqual([])
})

test('本地对局打开弹窗冻结回合计时，关闭后从剩余秒数继续', async ({ page }) => {
  await page.goto('/')
  await completeHotseatSetup(page)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 3500 })
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.setState({ turnStartedAt: Date.now() - 27500, handoff: null })
  })
  await page.getByRole('button', { name: '帮助' }).click()
  await expect(page.locator('.modal')).toBeVisible()
  // 在弹窗内停留超过原本剩余的 2.5 秒
  await page.waitForTimeout(2500)
  await page.locator('.modal-close').click()
  await expect(page.locator('.modal')).toBeHidden()

  await page.waitForTimeout(600)
  await expect(page.locator('.toast')).toHaveCount(0)
  await expect(page.locator('.mode-chip', { hasText: '思考' })).toBeVisible()
  // 关闭弹窗后计时正常恢复，剩余时间耗尽才触发超时跳过
  await expect(page.locator('.toast')).toContainText('思考超时', { timeout: 3500 })
})

test.describe('移动端体验适配', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })

  test('移动端顶栏操作按钮完整可见，设置与帮助不被裁切', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.scene.mobile')).toBeVisible()
    await expect(page.getByRole('button', { name: '设置' })).toBeVisible()
    await expect(page.getByRole('button', { name: '帮助' })).toBeVisible()
    const metrics = await page.locator('.topbar-actions').evaluate((actions) => {
      const box = actions.getBoundingClientRect()
      return {
        clientWidth: actions.clientWidth,
        scrollWidth: actions.scrollWidth,
        innerWidth: window.innerWidth,
        container: [box.left, box.right],
        buttons: [...actions.querySelectorAll('.top-btn')].map((button) => {
          const rect = button.getBoundingClientRect()
          return {
            label: button.getAttribute('aria-label') ?? button.textContent ?? '',
            left: rect.left,
            right: rect.right,
          }
        }),
      }
    })
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
    expect(metrics.buttons).toHaveLength(5)
    for (const button of metrics.buttons) {
      expect(button.left).toBeGreaterThanOrEqual(metrics.container[0] - 1)
      expect(button.right).toBeLessThanOrEqual(metrics.container[1] + 1)
      expect(button.right).toBeLessThanOrEqual(metrics.innerWidth)
    }
  })

  test('移动端战斗结果卡位于棋盘安全区且不遮挡角色卡与棋子', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'junqi.settings.v2',
        JSON.stringify({
          mode: 'hotseat',
          visibility: 'open',
          wordMode: 'two',
          sound: true,
          autoRotate: true,
          aiDifficulty: 'heuristic',
          aiTimeBudgetMs: 800,
          colorBlindAssist: true,
          animationLevel: 'reduced',
          battleFxLevel: 'simple',
          lowPerformanceMode: false,
          battleResultCard: true,
          battleRuleHints: true,
        }),
      )
    })
    await page.goto('/')
    await expect(page.locator('.scene.mobile')).toBeVisible()
    await completeHotseatSetup(page)

    await expect(page.locator('.player-card .relation-tag')).toHaveCount(4)
    await expect(page.locator('.acting-arrow')).toBeHidden()
    await expect.poll(() => page.locator('.piece-seat-shape').count()).toBeGreaterThan(0)

    await playDeterministicCapture(page)
    const card = page.locator('.battle-result-card')
    await expect(card).toBeVisible()
    await expect(card).toContainText(/胜|同归于尽/)
    const bubble = page.locator('.dialogue-bubble')
    await expect(bubble).toBeVisible()

    const report = await card.evaluate(
      visibleOverlapReport,
      '.topbar, .player-card, .piece, .move-marker, .mobile-footer, .dialogue-bubble',
    )
    expect(report.hits).toEqual([])

    const [cardBox, bubbleBox] = await Promise.all([card.boundingBox(), bubble.boundingBox()])
    const shellBox = await page.locator('.board-shell').boundingBox()
    expect(cardBox).not.toBeNull()
    expect(bubbleBox).not.toBeNull()
    expect(shellBox).not.toBeNull()
    if (cardBox && bubbleBox && shellBox) {
      expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(bubbleBox.y + 1)
      expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(shellBox.y + 1)
    }
    await expect(card).toBeHidden({ timeout: 3500 })

    await page.locator('.quick-chat-toggle').click()
    const chatPanel = page.locator('.quick-chat-panel')
    await expect(chatPanel).toBeVisible()
    const panelBox = await chatPanel.boundingBox()
    const footerBox = await page.locator('.mobile-footer').boundingBox()
    const sideActionsBox = await page.locator('.mobile-footer .side-actions').boundingBox()
    const stripBox = await page.locator('.player-strip').boundingBox()
    expect(panelBox).not.toBeNull()
    expect(footerBox).not.toBeNull()
    expect(sideActionsBox).not.toBeNull()
    expect(stripBox).not.toBeNull()
    if (panelBox && footerBox && sideActionsBox && stripBox) {
      expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(sideActionsBox.y + 1)
      expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(footerBox.y + 1)
      expect(panelBox.y).toBeGreaterThanOrEqual(stripBox.y + stripBox.height - 1)
    }
  })
})

async function seedFastHotseatSettings(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'junqi.settings.v2',
      JSON.stringify({
        mode: 'hotseat',
        visibility: 'open',
        wordMode: 'two',
        sound: false,
        autoRotate: false,
        aiDifficulty: 'heuristic',
        aiTimeBudgetMs: 800,
        colorBlindAssist: true,
        animationLevel: 'reduced',
        battleFxLevel: 'simple',
        lowPerformanceMode: false,
        battleResultCard: true,
        battleRuleHints: true,
        characterDialogue: true,
      }),
    )
  })
}

test.describe('移动端矮屏竖屏适配', () => {
  test.use({
    viewport: { width: 360, height: 640 },
    hasTouch: true,
    isMobile: true,
  })

  test('360x640 下通知栈并排显示且不压棋盘与快捷表情面板', async ({ page }) => {
    await seedFastHotseatSettings(page)
    await page.goto('/')
    await expect(page.locator('.scene.mobile')).toBeVisible()
    await completeHotseatSetup(page)
    await playDeterministicCapture(page)

    const card = page.locator('.battle-result-card')
    const bubble = page.locator('.dialogue-bubble')
    await expect(card).toBeVisible()
    await expect(bubble).toBeVisible()
    expect(
      (await card.evaluate(visibleOverlapReport, '.player-strip, .piece, .dialogue-bubble')).hits,
    ).toEqual([])
    expect(
      (await bubble.evaluate(visibleOverlapReport, '.player-strip, .piece, .battle-result-card'))
        .hits,
    ).toEqual([])

    const [cardBox, bubbleBox, shellBox] = await Promise.all([
      card.boundingBox(),
      bubble.boundingBox(),
      page.locator('.board-shell').boundingBox(),
    ])
    expect(cardBox).not.toBeNull()
    expect(bubbleBox).not.toBeNull()
    expect(shellBox).not.toBeNull()
    if (cardBox && bubbleBox && shellBox) {
      expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(bubbleBox.x + 1)
      expect(Math.max(cardBox.y + cardBox.height, bubbleBox.y + bubbleBox.height)).toBeLessThanOrEqual(
        shellBox.y + 1,
      )
    }
    await expect(card).toBeHidden({ timeout: 3500 })

    await page.locator('.quick-chat-toggle').click()
    const chatPanel = page.locator('.quick-chat-panel')
    await expect(chatPanel).toBeVisible()
    expect(
      (
        await chatPanel.evaluate(
          visibleOverlapReport,
          '.topbar, .player-strip, .mobile-footer, .side-actions, .mobile-tools, .stats-panel',
        )
      ).hits,
    ).toEqual([])
  })
})

test.describe('移动端横屏适配', () => {
  test.use({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
  })

  test('横屏下结果卡与台词位于棋盘左侧留白，不压棋盘与右侧面板', async ({ page }) => {
    await seedFastHotseatSettings(page)
    await page.goto('/')
    await expect(page.locator('.scene.mobile')).toBeVisible()
    await completeHotseatSetup(page)
    await playDeterministicCapture(page)

    const card = page.locator('.battle-result-card')
    const bubble = page.locator('.dialogue-bubble')
    await expect(card).toBeVisible()
    await expect(bubble).toBeVisible()
    expect(
      (await card.evaluate(visibleOverlapReport, '.topbar, .player-strip, .board-shell, .piece, .dialogue-bubble'))
        .hits,
    ).toEqual([])
    expect(
      (await bubble.evaluate(visibleOverlapReport, '.topbar, .player-strip, .board-shell, .piece, .battle-result-card'))
        .hits,
    ).toEqual([])

    const [cardBox, bubbleBox, shellBox] = await Promise.all([
      card.boundingBox(),
      bubble.boundingBox(),
      page.locator('.board-shell').boundingBox(),
    ])
    expect(cardBox).not.toBeNull()
    expect(bubbleBox).not.toBeNull()
    expect(shellBox).not.toBeNull()
    if (cardBox && bubbleBox && shellBox) {
      expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(shellBox.x + 1)
      expect(bubbleBox.x + bubbleBox.width).toBeLessThanOrEqual(shellBox.x + 1)
      expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(bubbleBox.y + 1)
    }
  })
})