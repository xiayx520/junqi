import { expect, test, type Page } from '@playwright/test'

const BASE_SETTINGS = {
  mode: 'hotseat',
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
  showMovedMarker: false,
  uiScale: 1,
  pieceFontSize: 'medium',
  highContrast: false,
  volumes: { music: 1, move: 1, battle: 1, countdown: 1 },
}

async function openWithSettings(page: Page, overrides: Record<string, unknown> = {}) {
  await page.addInitScript((settings) => {
    localStorage.setItem('junqi.settings.v2', JSON.stringify(settings))
  }, { ...BASE_SETTINGS, ...overrides })
  await page.goto('/')
}

async function openVisualSettings(page: Page) {
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: '视觉与体验' }).click()
}

async function closeSettings(page: Page) {
  await page.getByRole('button', { name: '关闭' }).click()
  await expect(page.locator('.modal')).toBeHidden()
}

async function finishHotseatSetup(page: Page, dismissPlayHandoff = true) {
  for (let seat = 0; seat < 4; seat += 1) {
    await page.getByRole('button', { name: '完成调度' }).click()
    if (seat < 3) {
      await expect(page.locator('.handoff')).toBeVisible()
      await page.getByRole('button', { name: '我已准备好' }).click()
    }
  }
  if (dismissPlayHandoff) {
    const ready = page.getByRole('button', { name: '我已准备好' })
    if (await ready.isVisible().catch(() => false)) await ready.click()
    await expect(page.locator('.handoff')).toBeHidden()
  }
  await expect(page.locator('.mode-chip', { hasText: '本地四人' })).toBeVisible()
}

async function cardSnapshots(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.player-card')].map((card) => {
      const avatar = card.querySelector('svg.avatar-emotion')
      return {
        seat: card.className.match(/seat-(\d)/)?.[1] ?? '',
        className: card.className,
        emotion: avatar?.getAttribute('data-emotion') ?? null,
        avatarClass: avatar?.getAttribute('class') ?? null,
        footer: card.querySelector('.card-footer')?.textContent ?? '',
      }
    }),
  )
}

async function statusOverlapReport(page: Page) {
  return page.evaluate(() => {
    const problems: string[] = []
    const selectors = [
      '.relation-tag',
      '.player-name',
      '.ai-chip',
      '.seat-chip',
      '.acting-ribbon',
      '.card-takeover',
      '.card-swap',
      '.view-switch',
      '.view-corner',
      '.out-stamp',
      '.card-footer',
    ]
    for (const chip of document.querySelectorAll('.avatar-status')) {
      const card = chip.closest('.player-card')
      if (!card) continue
      const cardRect = card.getBoundingClientRect()
      const chipRect = chip.getBoundingClientRect()
      if (
        chipRect.left < cardRect.left - 1 ||
        chipRect.right > cardRect.right + 1 ||
        chipRect.top < cardRect.top - 1 ||
        chipRect.bottom > cardRect.bottom + 1
      ) {
        problems.push(`${card.className} 状态小标超出卡片`)
      }
      for (const selector of selectors) {
        for (const node of card.querySelectorAll(selector)) {
          const style = getComputedStyle(node)
          if (style.display === 'none' || style.visibility === 'hidden') continue
          const rect = node.getBoundingClientRect()
          if (rect.width === 0 || rect.height === 0) continue
          const overlap =
            chipRect.left < rect.right - 1 &&
            chipRect.right > rect.left + 1 &&
            chipRect.top < rect.bottom - 1 &&
            chipRect.bottom > rect.top + 1
          if (overlap) problems.push(`${card.className} 状态小标与 ${selector} 重叠`)
        }
      }
    }
    return problems
  })
}

async function injectLiveRecord(
  page: Page,
  options: { capturedType: string; capturedOwner: number; turn: number },
) {
  await page.evaluate(async (value) => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    if (!state.game) throw new Error('当前没有进行中的对局')
    const game = structuredClone(state.game)
    const index = (game.record?.index ?? 0) + 1
    game.board['k2-1'] = { id: 'emotion-attacker', type: 'commander', owner: 0 }
    game.board['k2-2'] = {
      id: 'emotion-defender',
      type: value.capturedType,
      owner: value.capturedOwner,
    }
    game.record = {
      index,
      seat: 0,
      from: 'k2-1',
      to: 'k2-2',
      pieceType: 'commander',
      pieceId: 'emotion-attacker',
      capturedType: value.capturedType,
      capturedOwner: value.capturedOwner,
      outcome: 'attackerWins',
      commanderDown: false,
    }
    game.turn = value.turn
    game.winner = null
    game.revealedFlags = { 0: false, 1: false, 2: false, 3: false }
    mod.useJunqi.setState({ stage: 'play', handoff: null, game, modal: 'none' })
  }, options)
}

test('设置页展示六种情绪预览且桌面端不溢出', async ({ page }) => {
  await openWithSettings(page, { mode: 'ai' })
  await openVisualSettings(page)
  const section = page.locator('.settings-section:has(.emotion-preview-grid)')
  await section.scrollIntoViewIfNeeded()
  await expect(page.locator('.emotion-preview-card')).toHaveCount(6)
  await expect(page.locator('.emotion-preview-card b')).toHaveText([
    '常态',
    '思考',
    '得意',
    '紧张',
    '胜利',
    '失败',
  ])
  expect(
    await page
      .locator('.emotion-preview-card')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-emotion'))),
  ).toEqual(['idle', 'thinking', 'proud', 'tense', 'victory', 'defeat'])
  await expect(page.locator('.emotion-preview-card svg.avatar-emotion')).toHaveCount(6)
  await expect(page.locator('.emotion-preview-card .avatar-anim')).toHaveCount(0)
  const metrics = await page.evaluate(() => {
    const modal = document.querySelector('.modal')?.getBoundingClientRect()
    const body = document.querySelector('.modal-body')
    const previews = [...document.querySelectorAll('.emotion-preview-card')]
    const overflow = previews.filter((node) => {
      const rect = node.getBoundingClientRect()
      return !modal || rect.left < modal.left - 1 || rect.right > modal.right + 1
    }).length
    return {
      overflow,
      bodyOverflow: body ? body.scrollWidth - body.clientWidth : 0,
    }
  })
  expect(metrics).toEqual({ overflow: 0, bodyOverflow: 0 })
})

test('单机模式当前行动角色显示思考，减弱动画或关闭动态立绘后无持续动画', async ({ page }) => {
  await openWithSettings(page, { mode: 'ai', visibility: 'open' })
  await page.getByRole('button', { name: '完成调度' }).click()
  await expect(page.locator('.mode-chip', { hasText: '单机' })).toBeVisible()

  const selfAvatar = page.locator('.player-card.seat-0 svg.avatar-emotion')
  await expect(selfAvatar).toHaveAttribute('data-emotion', 'thinking')
  await expect(selfAvatar).toHaveClass(/avatar-emotion-thinking/)
  await expect(page.locator('.player-card.seat-0')).toHaveClass(/emotion-thinking/)
  await expect(page.locator('.player-card.seat-1 svg.avatar-emotion')).toHaveAttribute(
    'data-emotion',
    'idle',
  )
  await expect(page.locator('.player-card.seat-0 .avatar-anim')).toHaveCount(2)
  expect(
    await page.locator('.player-card.seat-0 .avatar-breathe').evaluate((node) => {
      return getComputedStyle(node).animationName
    }),
  ).toBe('avatarBreathe')
  expect(
    await page.locator('.player-card.active .acting-ribbon').evaluate((node) => {
      return getComputedStyle(node, '::after').animationName
    }),
  ).toBe('ribbonFlow')

  await openVisualSettings(page)
  await page.getByRole('button', { name: '减弱动画' }).click()
  await closeSettings(page)
  await expect(selfAvatar).toHaveAttribute('data-emotion', 'thinking')
  await expect(page.locator('.avatar-anim')).toHaveCount(0)
  expect(
    await page.locator('.player-card.active').evaluate((node) => {
      return getComputedStyle(node).animationName
    }),
  ).toBe('none')
  expect(
    await page.locator('.player-card.active .acting-ribbon').evaluate((node) => {
      return getComputedStyle(node, '::after').animationName
    }),
  ).toBe('none')

  await openVisualSettings(page)
  await page.getByRole('button', { name: '完整动画' }).click()
  await page.getByRole('button', { name: '动态立绘' }).click()
  await closeSettings(page)
  await expect(selfAvatar).toHaveAttribute('data-emotion', 'thinking')
  await expect(page.locator('.avatar-anim')).toHaveCount(0)
})

test('本地四人全明：公开吃子触发短暂得意并自动回落', async ({ page }) => {
  await openWithSettings(page, { mode: 'hotseat', visibility: 'open' })
  await finishHotseatSetup(page)

  await injectLiveRecord(page, { capturedType: 'platoonCommander', capturedOwner: 1, turn: 2 })
  const selfAvatar = page.locator('.player-card.seat-0 svg.avatar-emotion')
  await expect(selfAvatar).toHaveAttribute('data-emotion', 'proud')
  await expect(selfAvatar).toHaveClass(/avatar-emotion-proud/)
  await expect(page.locator('.player-card.seat-0')).toHaveClass(/emotion-proud/)
  await expect(page.locator('.player-card.seat-2 svg.avatar-emotion')).toHaveAttribute(
    'data-emotion',
    'thinking',
  )
  expect(await statusOverlapReport(page)).toEqual([])

  await expect(selfAvatar).toHaveAttribute('data-emotion', 'idle', { timeout: 2500 })
  await expect(page.locator('.player-card.seat-0')).toHaveClass(/emotion-idle/)
  await expect(page.locator('.player-card.seat-2 svg.avatar-emotion')).toHaveAttribute(
    'data-emotion',
    'thinking',
  )
})

test('暗棋下吃掉不同隐藏棋种角色卡情绪与属性完全一致', async ({ page }) => {
  await openWithSettings(page, { mode: 'hotseat', visibility: 'dark' })
  for (let seat = 0; seat < 4; seat += 1) {
    await page.getByRole('button', { name: '完成调度' }).click()
    if (seat < 3) {
      await expect(page.locator('.handoff')).toBeVisible()
      await page.getByRole('button', { name: '我已准备好' }).click()
    }
  }
  await expect(page.locator('.handoff-kicker')).toHaveText('回合交接')
  const handoffAvatar = page.locator('.handoff-avatar svg.avatar-emotion')
  await expect(handoffAvatar).toHaveAttribute('data-emotion', 'thinking')
  await expect(page.locator('.handoff-avatar .avatar-anim')).toHaveCount(2)
  await page.getByRole('button', { name: '我已准备好' }).click()
  await expect(page.locator('.handoff')).toBeHidden()

  await injectLiveRecord(page, { capturedType: 'mine', capturedOwner: 2, turn: 1 })
  await expect(page.locator('.player-card.seat-1 svg.avatar-emotion')).toHaveAttribute(
    'data-emotion',
    'thinking',
  )
  await page.waitForTimeout(180)
  const mineSnapshot = await cardSnapshots(page)
  expect(mineSnapshot.find((item) => item.seat === '0')?.emotion).toBe('idle')

  await injectLiveRecord(page, { capturedType: 'divisionCommander', capturedOwner: 2, turn: 1 })
  await page.waitForTimeout(180)
  const commanderSnapshot = await cardSnapshots(page)
  expect(commanderSnapshot).toEqual(mineSnapshot)
  await expect(page.locator('svg[data-emotion="proud"]')).toHaveCount(0)
})

test('结算按胜负切换胜利与失败，和棋统一常态', async ({ page }) => {
  await openWithSettings(page, { mode: 'hotseat', visibility: 'open' })
  await finishHotseatSetup(page)

  const setWinner = async (winner: number | 'draw') => {
    await page.evaluate(async (value) => {
      const mod = await import('/src/store/gameStore.ts')
      const state = mod.useJunqi.getState()
      if (!state.game) throw new Error('当前没有进行中的对局')
      const game = structuredClone(state.game)
      game.winner = value
      game.revealedFlags = { 0: false, 1: false, 2: false, 3: false }
      mod.useJunqi.setState({ stage: 'end', game, handoff: null, modal: 'none' })
    }, winner)
  }

  await setWinner(0)
  await expect(page.locator('.player-card.seat-0 svg.avatar-emotion')).toHaveAttribute(
    'data-emotion',
    'victory',
  )
  await expect(page.locator('.player-card.seat-2 svg.avatar-emotion')).toHaveAttribute(
    'data-emotion',
    'victory',
  )
  await expect(page.locator('.player-card.seat-1 svg.avatar-emotion')).toHaveAttribute(
    'data-emotion',
    'defeat',
  )
  await expect(page.locator('.player-card.seat-3 svg.avatar-emotion')).toHaveAttribute(
    'data-emotion',
    'defeat',
  )
  await expect(page.locator('.player-card.seat-0')).toHaveClass(/emotion-victory/)
  await expect(page.locator('.player-card.seat-1')).toHaveClass(/emotion-defeat/)
  await expect(page.locator('.player-card.seat-0 svg.avatar-emotion')).toHaveClass(
    /avatar-emotion-victory/,
  )
  await expect(page.locator('.player-card.seat-1 svg.avatar-emotion')).toHaveClass(
    /avatar-emotion-defeat/,
  )
  expect(await statusOverlapReport(page)).toEqual([])

  await setWinner('draw')
  await expect(page.locator('svg[data-emotion="victory"]')).toHaveCount(0)
  await expect(page.locator('svg[data-emotion="defeat"]')).toHaveCount(0)
  await expect(page.locator('.player-card svg.avatar-emotion[data-emotion="idle"]')).toHaveCount(4)
})

test('联机离线与 AI 代管状态层显示在头像区域且不遮挡卡片信息', async ({ page }) => {
  await openWithSettings(page, { mode: 'hotseat', visibility: 'open' })
  await finishHotseatSetup(page)

  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    if (!state.game) throw new Error('当前没有进行中的对局')
    const game = structuredClone(state.game)
    game.winner = null
    game.turn = 0
    game.revealedFlags = { 0: false, 1: false, 2: false, 3: false }
    game.eliminated = { 0: false, 1: false, 2: false, 3: false }
    mod.useJunqi.setState({
      stage: 'play',
      game,
      handoff: null,
      modal: 'none',
      settings: { ...state.settings, mode: 'online', visibility: 'dark' },
      roomId: 'ROOM1',
      roomStatus: 'play',
      mySeat: 0,
      perspective: 0,
      spectating: false,
      roomDuel: false,
      roomSeats: [
        { seat: 0, name: '青衫客', connected: true, confirmed: true, replaying: false },
        { seat: 1, name: '沙鸥', connected: false, confirmed: true, replaying: false },
        { seat: 2, name: '北辰', connected: true, confirmed: true, replaying: false },
        { seat: 3, name: '听雨', connected: false, confirmed: true, replaying: false },
      ],
      takeover: { 0: false, 1: true, 2: false, 3: false },
    })
  })

  const takeoverCard = page.locator('.player-card.seat-1')
  const offlineCard = page.locator('.player-card.seat-3')
  await expect(takeoverCard.locator('.avatar-status')).toHaveText('无线电接管')
  await expect(takeoverCard.locator('.acting-ribbon')).toHaveText('AI 代管')
  await expect(takeoverCard).toHaveClass(/offline-player/)
  await expect(takeoverCard).toHaveClass(/takeover-active/)
  await expect(offlineCard.locator('.avatar-status')).toHaveText('通讯中断')
  await expect(offlineCard).toHaveClass(/offline-player/)
  await expect(offlineCard).not.toHaveClass(/takeover-active/)
  await expect(page.locator('.player-card.seat-0 .avatar-status')).toHaveCount(0)
  await expect(page.locator('.player-card.seat-2 .avatar-status')).toHaveCount(0)

  expect(
    await takeoverCard.locator('.card-avatar-wrap').evaluate((node) => {
      return getComputedStyle(node, '::after').animationName
    }),
  ).toBe('avatarScan')
  expect(
    await takeoverCard.locator('.avatar-status').evaluate((node) => {
      return getComputedStyle(node).animationName
    }),
  ).toBe('takeoverGlow')
  expect(await statusOverlapReport(page)).toEqual([])
})

test.describe('移动端情绪适配', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })

  test('设置页六种预览完整可见，对局角色卡保持紧凑且无新增重叠', async ({ page }) => {
    await openWithSettings(page, { mode: 'hotseat', visibility: 'open' })
    await openVisualSettings(page)
    const section = page.locator('.settings-section:has(.emotion-preview-grid)')
    await section.scrollIntoViewIfNeeded()
    await expect(page.locator('.emotion-preview-card')).toHaveCount(6)
    const previewOverflow = await page.evaluate(() => {
      const modal = document.querySelector('.modal')?.getBoundingClientRect()
      const body = document.querySelector('.modal-body')
      const cards = [...document.querySelectorAll('.emotion-preview-card')]
      return {
        outside: cards.filter((node) => {
          const rect = node.getBoundingClientRect()
          return (
            !modal ||
            rect.left < modal.left - 1 ||
            rect.right > modal.right + 1 ||
            rect.right > window.innerWidth + 1
          )
        }).length,
        bodyOverflow: body ? body.scrollWidth - body.clientWidth : 0,
      }
    })
    expect(previewOverflow).toEqual({ outside: 0, bodyOverflow: 0 })
    await closeSettings(page)

    await finishHotseatSetup(page)
    await expect(page.locator('.card-avatar-wrap')).toHaveCount(4)
    await expect(page.locator('.card-avatar-wrap:visible')).toHaveCount(0)
    await expect(page.locator('.avatar-status:visible')).toHaveCount(0)
    const report = await page.evaluate(() => {
      const problems: string[] = []
      const selectors = [
        '.relation-tag',
        '.player-name',
        '.ai-chip',
        '.seat-chip',
        '.acting-ribbon',
        '.view-corner',
        '.out-stamp',
      ]
      for (const card of document.querySelectorAll('.player-card')) {
        const cardRect = card.getBoundingClientRect()
        if (Math.round(cardRect.height) !== 46) problems.push(`${card.className} 高度变化`)
        const rects: Array<{ selector: string; left: number; right: number; top: number; bottom: number }> = []
        for (const selector of selectors) {
          for (const node of card.querySelectorAll(selector)) {
            const style = getComputedStyle(node)
            if (style.display === 'none' || style.visibility === 'hidden') continue
            const rect = node.getBoundingClientRect()
            if (rect.width === 0 || rect.height === 0) continue
            if (
              rect.left < cardRect.left - 1 ||
              rect.right > cardRect.right + 1 ||
              rect.top < cardRect.top - 1 ||
              rect.bottom > cardRect.bottom + 1
            ) {
              problems.push(`${card.className} ${selector} 超出卡片`)
            }
            rects.push({
              selector,
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
            })
          }
        }
        for (let i = 0; i < rects.length; i += 1) {
          for (let j = i + 1; j < rects.length; j += 1) {
            const a = rects[i]
            const b = rects[j]
            if (
              a.left < b.right - 1 &&
              a.right > b.left + 1 &&
              a.top < b.bottom - 1 &&
              a.bottom > b.top + 1
            ) {
              problems.push(`${card.className} ${a.selector} <> ${b.selector}`)
            }
          }
        }
      }
      return problems
    })
    expect(report).toEqual([])
  })
})