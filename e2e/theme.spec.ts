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

async function openVisualSettings(page: Page) {
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: '视觉与体验' }).click()
}

async function closeSettings(page: Page) {
  await page.getByRole('button', { name: '关闭' }).click()
  await expect(page.locator('.modal')).toBeHidden()
}

test('野战指挥所主题即时生效、刷新保留，材质纹理与棋子皮肤开关可用', async ({ page }) => {
  await page.goto('/')
  await openVisualSettings(page)
  await expect(page.locator('.theme-card')).toHaveCount(4)
  await page.locator('.theme-card[data-theme-id="fieldHQ"]').click()
  await closeSettings(page)

  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'fieldHQ')
  await expect(page.locator('.decor-field')).toHaveCSS('display', 'block')
  await expect(page.locator('.decor-classic')).toHaveCSS('display', 'none')
  await expect(page.locator('.board-svg .rails path').first()).toHaveCSS('stroke', 'rgb(36, 43, 39)')
  expect(
    await page.locator('.board').evaluate((element) => getComputedStyle(element).backgroundImage),
  ).toContain('linear-gradient')
  await expect(page.locator('.piece.face-up .piece-glyph').first()).toBeVisible()
  await expect(page.locator('.piece.face-up.type-commander').first()).toBeVisible()
  await expect(page.locator('.piece.face-down[class*="type-"]')).toHaveCount(0)

  await openVisualSettings(page)
  await page.getByRole('button', { name: '材质纹理', exact: true }).click()
  await expect(html).toHaveAttribute('data-material-texture', 'false')
  expect(
    await page.evaluate(
      () => getComputedStyle(document.querySelector('.scene') as Element, '::before').display,
    ),
  ).toBe('none')
  await expect(page.locator('.decor-contours')).toHaveCSS('display', 'none')

  await page.getByRole('button', { name: '经典棋面' }).click()
  await expect(html).toHaveAttribute('data-piece-skin', 'classic')
  await closeSettings(page)
  await expect(page.locator('.piece-glyph').first()).toHaveCSS('display', 'none')

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'fieldHQ')
  await expect(html).toHaveAttribute('data-material-texture', 'false')
  await expect(html).toHaveAttribute('data-piece-skin', 'classic')
  await expect(page.locator('.decor-field')).toHaveCSS('display', 'block')
})

test('对局进行中切换主题不重置步数、选中棋子与合法落点', async ({ page }) => {
  await page.goto('/')
  await completeHotseatSetup(page)
  await page.locator('button.node-hit[data-node="h0-5-2"]').click()
  await expect(page.locator('.piece.selected')).toHaveCount(1)
  await expect(page.locator('.move-marker').first()).toBeVisible()
  const stepBefore = await page.locator('.step-panel').innerText()

  await openVisualSettings(page)
  await page.locator('.theme-card[data-theme-id="fieldHQ"]').click()
  await closeSettings(page)

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'fieldHQ')
  await expect(page.locator('.mode-chip', { hasText: '本地四人' })).toBeVisible()
  await expect(page.locator('.piece.selected')).toHaveCount(1)
  await expect(page.locator('.move-marker').first()).toBeVisible()
  expect(await page.locator('.step-panel').innerText()).toBe(stepBefore)
})

test('经典与野战主题下司令、军长和炸弹悬停同样高亮', async ({ page }) => {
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
        colorBlindAssist: false,
        animationLevel: 'full',
        battleFxLevel: 'full',
        lowPerformanceMode: false,
        battleResultCard: false,
        battleRuleHints: false,
        theme: 'classic',
        pieceSkin: 'theme',
        materialTexture: true,
        avatarAnimate: false,
        showMovedMarker: false,
        uiScale: 1,
        pieceFontSize: 'medium',
        highContrast: false,
        volumes: { move: 1, battle: 1, countdown: 0 },
      }),
    )
  })
  await page.goto('/')
  await completeHotseatSetup(page)

  const selectors = [
    '.piece.owner-0.face-up.type-commander[data-node]',
    '.piece.owner-0.face-up.type-armyCommander[data-node]',
    '.piece.owner-0.face-up.type-bomb[data-node]',
  ]

  for (const themeId of ['classic', 'fieldHQ'] as const) {
    await openVisualSettings(page)
    await page.locator(`.theme-card[data-theme-id="${themeId}"]`).click()
    await closeSettings(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', themeId)

    for (const selector of selectors) {
      const piece = page.locator(selector).first()
      await expect(piece).toBeVisible()
      const node = await piece.getAttribute('data-node')
      expect(node).toBeTruthy()
      await page.locator(`button.node-hit[data-node="${node}"]`).hover()
      await expect(piece).toHaveClass(/\bhovered\b/)
      const hoverShadow = await piece.evaluate((element) => getComputedStyle(element).boxShadow)
      expect(hoverShadow).toContain('rgb(255, 255, 255) 0px 0px 0px 2px')
      await page.mouse.move(2, 2)
      await expect(piece).not.toHaveClass(/\bhovered\b/)
    }
  }
})

test('Q 版空位落点与棋盘方格清晰区分，四种主题下攻击红框贴合目标棋子', async ({ page }) => {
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
        colorBlindAssist: false,
        animationLevel: 'full',
        battleFxLevel: 'simple',
        lowPerformanceMode: false,
        battleResultCard: false,
        battleRuleHints: false,
        theme: 'classic',
        pieceSkin: 'theme',
        materialTexture: true,
        avatarAnimate: false,
        showMovedMarker: false,
        uiScale: 1,
        pieceFontSize: 'medium',
        highContrast: false,
        volumes: { move: 1, battle: 1, countdown: 1 },
      }),
    )
  })
  await page.goto('/')
  await completeHotseatSetup(page)
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    if (!state.game) throw new Error('当前没有可用的对局棋盘')
    const game = structuredClone(state.game)
    game.board['h0-5-2'] = { id: 'marker-attacker', type: 'platoonCommander', owner: 0 }
    game.board['k2-1'] = { id: 'marker-defender', type: 'regimentCommander', owner: 1 }
    game.turn = 0
    game.moveCount = 0
    game.noCaptureMoves = 0
    game.eliminated = { 0: false, 1: false, 2: false, 3: false }
    game.revealedFlags = { 0: false, 1: false, 2: false, 3: false }
    game.winner = null
    game.lastMove = null
    game.record = null
    mod.useJunqi.setState({
      stage: 'play',
      game: structuredClone(game),
      timeline: [structuredClone(game)],
      handoff: null,
      selected: null,
      legalTargets: [],
      marks: {},
      perspective: 0,
      replayIndex: null,
      autoPlay: false,
      modal: 'none',
      effect: null,
      paused: false,
    })
  })
  await page.locator('button.node-hit[data-node="h0-5-2"]').click()
  await expect(page.locator('.move-marker.empty').first()).toBeVisible()
  await expect(page.locator('.move-marker.capture')).toHaveCount(1)

  const themes = [
    { id: 'chibiAcademy', radius: '12px' },
    { id: 'classic', radius: '4px' },
    { id: 'fieldHQ', radius: '3px' },
    { id: 'inkLegion', radius: '5px' },
  ] as const

  for (const theme of themes) {
    await openVisualSettings(page)
    await page.locator(`.theme-card[data-theme-id="${theme.id}"]`).click()
    await closeSettings(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.id)

    if (theme.id === 'chibiAcademy') {
      const emptyStyle = await page.locator('.move-marker.empty').first().evaluate((element) => {
        const style = getComputedStyle(element)
        return {
          width: style.width,
          height: style.height,
          borderColor: style.borderColor,
          backgroundImage: style.backgroundImage,
          boxShadow: style.boxShadow,
          animationName: style.animationName,
          animationDuration: style.animationDuration,
        }
      })
      expect(emptyStyle.width).toBe('22px')
      expect(emptyStyle.height).toBe('22px')
      expect(emptyStyle.borderColor).toBe('rgb(16, 47, 71)')
      expect(emptyStyle.backgroundImage).toContain('rgb(255, 95, 20)')
      expect(emptyStyle.boxShadow).toContain('rgb(255, 253, 244)')
      expect(emptyStyle.boxShadow).toContain('rgba(255, 100, 20, 0.78)')
      expect(emptyStyle.backgroundImage).not.toContain('rgb(84, 211, 223)')
      expect(emptyStyle.animationName).toBe('markerPulse')
      expect(emptyStyle.animationDuration).toBe('1.15s')
    }

    if (theme.id === 'inkLegion') {
      const emptyStyle = await page.locator('.move-marker.empty').first().evaluate((element) => {
        const style = getComputedStyle(element)
        return {
          width: style.width,
          height: style.height,
          borderColor: style.borderColor,
          backgroundImage: style.backgroundImage,
          boxShadow: style.boxShadow,
          animationName: style.animationName,
          animationDuration: style.animationDuration,
        }
      })
      expect(emptyStyle.width).toBe('22px')
      expect(emptyStyle.height).toBe('22px')
      expect(emptyStyle.borderColor).toBe('rgb(12, 69, 43)')
      expect(emptyStyle.backgroundImage).toContain('rgb(47, 162, 90)')
      expect(emptyStyle.boxShadow).toContain('rgba(255, 250, 235, 0.94)')
      expect(emptyStyle.backgroundImage).not.toContain('rgb(181, 74, 55)')
      expect(emptyStyle.animationName).toBe('markerPulse')
      expect(emptyStyle.animationDuration).toBe('1.15s')
    }

    const captureReport = await page.evaluate(() => {
      const marker = document.querySelector('.move-marker.capture') as Element
      const piece = document.querySelector('.piece[data-node="k2-1"]') as Element
      const markerRect = marker.getBoundingClientRect()
      const pieceRect = piece.getBoundingClientRect()
      const markerStyle = getComputedStyle(marker)
      const ringStyle = getComputedStyle(marker, '::after')
      return {
        markerRadius: markerStyle.borderRadius,
        markerAnimation: markerStyle.animationName,
        markerAnimationDuration: markerStyle.animationDuration,
        markerBorderColor: markerStyle.borderColor,
        ringAnimation: ringStyle.animationName,
        ringAnimationDuration: ringStyle.animationDuration,
        ringBorderColor: ringStyle.borderColor,
        markerRect: [markerRect.left, markerRect.top, markerRect.width, markerRect.height],
        pieceRect: [pieceRect.left, pieceRect.top, pieceRect.width, pieceRect.height],
      }
    })
    expect(captureReport.markerRadius).toBe(theme.radius)
    expect(captureReport.markerAnimation).toBe('markerPulse')
    expect(captureReport.markerAnimationDuration).toBe('0.9s')
    expect(captureReport.ringAnimation).toBe('captureRingPulse')
    expect(captureReport.ringAnimationDuration).toBe('0.9s')
    if (theme.id === 'chibiAcademy') {
      expect(captureReport.markerBorderColor).toBe('rgb(255, 51, 87)')
      expect(captureReport.ringBorderColor).toBe('rgb(255, 51, 87)')
    } else {
      expect(captureReport.markerBorderColor).toBe('rgb(255, 74, 54)')
      expect(captureReport.ringBorderColor).toBe('rgb(255, 74, 54)')
    }
    for (let i = 0; i < captureReport.markerRect.length; i += 1) {
      expect(captureReport.markerRect[i]).toBeCloseTo(captureReport.pieceRect[i], 1)
    }
  }
})

test('暗棋背面四座位纹样一致且不泄露棋种，已机动标记只依赖公开走子记录', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'junqi.settings.v2',
      JSON.stringify({
        mode: 'hotseat',
        visibility: 'dark',
        wordMode: 'two',
        sound: true,
        autoRotate: true,
        aiDifficulty: 'heuristic',
        aiTimeBudgetMs: 800,
        colorBlindAssist: false,
        animationLevel: 'full',
        battleFxLevel: 'full',
        lowPerformanceMode: false,
        battleResultCard: true,
        battleRuleHints: false,
        theme: 'fieldHQ',
        pieceSkin: 'theme',
        materialTexture: true,
        avatarAnimate: true,
        showMovedMarker: true,
        uiScale: 1,
        pieceFontSize: 'medium',
        highContrast: false,
        volumes: { move: 1, battle: 1, countdown: 1 },
      }),
    )
  })
  await page.goto('/')
  await completeHotseatSetup(page)

  await expect(page.locator('.piece.face-down')).toHaveCount(75)
  await expect(page.locator('.piece.face-down .piece-back')).toHaveCount(75)
  await expect(page.locator('.piece.face-down .piece-back-emblem')).toHaveCount(75)
  await expect(page.locator('.piece.face-down .piece-glyph')).toHaveCount(0)
  await expect(page.locator('.piece.face-down .piece-label')).toHaveCount(0)
  await expect(page.locator('.piece.face-down[class*="type-"]')).toHaveCount(0)
  await expect(page.locator('.piece-moved-mark')).toHaveCount(0)

  const readBackStyles = () =>
    page.evaluate(() => {
      const byOwner: Record<string, { pattern: string[]; emblem: string[]; sizes: string[] }> = {}
      for (const piece of document.querySelectorAll('.piece.face-down')) {
        const owner = [...piece.classList].find((name) => name.startsWith('owner-')) ?? 'owner-?'
        const back = piece.querySelector('.piece-back') as Element
        const before = getComputedStyle(back, '::before')
        const after = getComputedStyle(back, '::after')
        const rect = piece.getBoundingClientRect()
        const entry = (byOwner[owner] ??= { pattern: [], emblem: [], sizes: [] })
        entry.pattern.push(before.backgroundImage || before.background)
        entry.emblem.push(after.borderColor)
        entry.sizes.push(`${Math.round(rect.width)}x${Math.round(rect.height)}`)
      }
      return byOwner
    })

  const firstTurnStyles = await readBackStyles()
  expect(Object.keys(firstTurnStyles).sort()).toEqual(['owner-1', 'owner-2', 'owner-3'])

  await page.locator('button.node-hit[data-node="h0-5-2"]').click()
  await expect(page.locator('.move-marker').first()).toBeVisible()
  await page.locator('button.node-hit[data-node="k2-1"]').click()
  await expect(page.locator('.handoff')).toBeVisible()
  await page.getByRole('button', { name: '我已准备好' }).click()
  await expect(page.locator('.handoff')).toBeHidden()
  await expect.poll(() => page.locator('.piece-moved-mark').count()).toBe(1)
  await expect(page.locator('.piece.face-down .piece-moved-mark')).toHaveCount(1)
  await expect(page.locator('.piece.face-down .piece-glyph')).toHaveCount(0)

  const secondTurnStyles = await readBackStyles()
  const backStyles = { ...firstTurnStyles, ...secondTurnStyles }
  expect(Object.keys(backStyles).sort()).toEqual(['owner-0', 'owner-1', 'owner-2', 'owner-3'])
  for (const owner of Object.keys(backStyles)) {
    const entry = backStyles[owner]
    expect(entry.pattern.length).toBeGreaterThan(0)
    expect(new Set(entry.pattern).size).toBe(1)
    expect(entry.pattern[0]).not.toBe('none')
    expect(entry.emblem[0]).not.toBe('rgba(0, 0, 0, 0)')
  }
  expect(new Set(Object.values(backStyles).map((entry) => entry.pattern[0])).size).toBe(4)
  expect(new Set(Object.values(backStyles).map((entry) => entry.emblem[0])).size).toBe(4)
  for (const owner of Object.keys(secondTurnStyles)) {
    if (firstTurnStyles[owner]) {
      expect(secondTurnStyles[owner].pattern[0]).toBe(firstTurnStyles[owner].pattern[0])
      expect(secondTurnStyles[owner].emblem[0]).toBe(firstTurnStyles[owner].emblem[0])
    }
  }

  const darkPiece = page.locator('.piece.face-down').first()
  const darkNode = await darkPiece.getAttribute('data-node')
  expect(darkNode).toBeTruthy()
  await page.locator(`button.node-hit[data-node="${darkNode}"]`).click({ button: 'right' })
  await expect(page.locator('.mark-picker')).toBeVisible()
  await page.locator('.mark-symbol-btn', { hasText: '!' }).click()
  await expect(darkPiece.locator('.piece-mark')).toBeVisible()
  const layers = await darkPiece.evaluate((piece) => {
    const z = (selector: string) => Number(getComputedStyle(piece.querySelector(selector) as Element).zIndex)
    const moved = piece.querySelector('.piece-moved-mark')
    return {
      mark: z('.piece-mark'),
      back: z('.piece-back'),
      moved: moved ? Number(getComputedStyle(moved).zIndex) : 0,
    }
  })
  expect(layers.mark).toBeGreaterThan(layers.back)
  expect(layers.mark).toBeGreaterThan(layers.moved)
})

test('左右两家明棋徽记与色弱辅助随视角定位到右上角与右下角', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'junqi.settings.v2',
      JSON.stringify({
        mode: 'hotseat',
        visibility: 'open',
        wordMode: 'two',
        sound: true,
        autoRotate: false,
        aiDifficulty: 'heuristic',
        aiTimeBudgetMs: 800,
        colorBlindAssist: true,
        animationLevel: 'full',
        battleFxLevel: 'full',
        lowPerformanceMode: false,
        battleResultCard: true,
        battleRuleHints: false,
        theme: 'fieldHQ',
        pieceSkin: 'theme',
        materialTexture: true,
        avatarAnimate: true,
        showMovedMarker: false,
        uiScale: 1,
        pieceFontSize: 'medium',
        highContrast: false,
        volumes: { move: 1, battle: 1, countdown: 1 },
      }),
    )
  })
  await page.goto('/')
  await completeHotseatSetup(page)
  await expect(page.locator('.piece.owner-3.face-up')).toHaveCount(25)
  await expect(page.locator('.piece.owner-1.face-up')).toHaveCount(25)

  const marks = await page.evaluate(() => {
    const read = (selector: string) => {
      const piece = document.querySelector(selector) as Element
      const glyph = piece.querySelector('.piece-glyph') as Element
      const seat = piece.querySelector('.piece-seat-shape') as Element
      const p = piece.getBoundingClientRect()
      const position = (el: Element) => {
        const rect = el.getBoundingClientRect()
        return {
          dx: (rect.left + rect.right) / 2 - (p.left + p.right) / 2,
          dy: (rect.top + rect.bottom) / 2 - (p.top + p.bottom) / 2,
        }
      }
      return {
        glyph: { ...position(glyph), transform: getComputedStyle(glyph).transform },
        seat: { ...position(seat), transform: getComputedStyle(seat).transform },
      }
    }
    return {
      bottom: read('.piece.owner-0.face-up'),
      left: read('.piece.owner-3.face-up'),
      right: read('.piece.owner-1.face-up'),
    }
  })

  // 下方视角：军徽在右上角，色弱辅助在右下角
  expect(marks.bottom.glyph.dx).toBeGreaterThan(0)
  expect(marks.bottom.glyph.dy).toBeLessThan(0)
  expect(marks.bottom.seat.dx).toBeGreaterThan(0)
  expect(marks.bottom.seat.dy).toBeGreaterThan(0)
  expect(marks.bottom.glyph.transform).toBe('none')
  expect(marks.bottom.seat.transform).toBe('none')
  // 左家视角的右上角 = 屏幕右下角、右下角 = 屏幕左下角，文字顺时针旋转
  expect(marks.left.glyph.dx).toBeGreaterThan(0)
  expect(marks.left.glyph.dy).toBeGreaterThan(0)
  expect(marks.left.seat.dx).toBeLessThan(0)
  expect(marks.left.seat.dy).toBeGreaterThan(0)
  expect(marks.left.glyph.transform).not.toBe('none')
  expect(marks.left.seat.transform).not.toBe('none')
  // 右家视角的右上角 = 屏幕左上角、右下角 = 屏幕右上角，文字逆时针旋转
  expect(marks.right.glyph.dx).toBeLessThan(0)
  expect(marks.right.glyph.dy).toBeLessThan(0)
  expect(marks.right.seat.dx).toBeGreaterThan(0)
  expect(marks.right.seat.dy).toBeLessThan(0)
  expect(marks.right.glyph.transform).not.toBe('none')
  expect(marks.right.seat.transform).not.toBe('none')
})

test.describe('移动端野战指挥所', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })

  test('主题生效时棋盘不横向溢出，移动端装饰降级且设置页主题卡可读', async ({ page }) => {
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
          colorBlindAssist: false,
          animationLevel: 'full',
          battleFxLevel: 'full',
          lowPerformanceMode: false,
          battleResultCard: true,
          battleRuleHints: false,
          theme: 'fieldHQ',
          pieceSkin: 'theme',
          materialTexture: true,
          avatarAnimate: true,
          showMovedMarker: false,
          uiScale: 1,
          pieceFontSize: 'medium',
          highContrast: false,
          volumes: { move: 1, battle: 1, countdown: 1 },
        }),
      )
    })
    await page.goto('/')
    await expect(page.locator('.scene.mobile')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'fieldHQ')
    await expect(page.locator('.decor-field')).toHaveCSS('display', 'block')
    await expect(page.locator('.decor-contours')).toHaveCSS('display', 'none')

    const metrics = await page.evaluate(() => {
      const shell = document.querySelector('.board-shell') as Element
      const board = document.querySelector('.board') as Element
      const shellRect = shell.getBoundingClientRect()
      const boardRect = board.getBoundingClientRect()
      const scene = document.querySelector('.scene') as Element
      const sceneRect = scene.getBoundingClientRect()
      return {
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        shell: [shellRect.left, shellRect.right, shellRect.top, shellRect.bottom],
        board: [boardRect.left, boardRect.right, boardRect.top, boardRect.bottom],
        scene: [sceneRect.left, sceneRect.right, sceneRect.top, sceneRect.bottom],
      }
    })
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth)
    expect(metrics.shell[0]).toBeGreaterThanOrEqual(-1)
    expect(metrics.shell[1]).toBeLessThanOrEqual(metrics.innerWidth + 1)
    expect(metrics.board[0]).toBeGreaterThanOrEqual(metrics.shell[0] - 1)
    expect(metrics.board[1]).toBeLessThanOrEqual(metrics.shell[1] + 1)
    expect(metrics.board[2]).toBeGreaterThanOrEqual(metrics.scene[2] - 1)
    expect(metrics.board[3]).toBeLessThanOrEqual(metrics.scene[3] + 1)

    await openVisualSettings(page)
    await expect(page.locator('.theme-card')).toHaveCount(4)
    await expect(page.locator('.theme-card[data-theme-id="fieldHQ"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    const overflow = await page.evaluate(() => {
      const modal = document.querySelector('.modal') as Element
      const rect = modal.getBoundingClientRect()
      return [...document.querySelectorAll('.modal-body button, .modal-body .theme-card, .modal-body .toggle')]
        .filter((element) => {
          const box = element.getBoundingClientRect()
          return box.width > 0 && (box.left < rect.left - 1 || box.right > rect.right + 1)
        })
        .map((element) => element.className)
    })
    expect(overflow).toEqual([])
  })
})

test('Q 版军校主题即时生效并刷新保留：圆角棋子、明快棋盘与 Q 版角色', async ({ page }) => {
    await page.goto('/')
    await openVisualSettings(page)
    await expect(page.locator('.theme-card')).toHaveCount(4)
    await page.locator('.theme-card[data-theme-id="chibiAcademy"]').click()

    const html = page.locator('html')
    await expect(html).toHaveAttribute('data-theme', 'chibiAcademy')
    await expect(page.locator('.theme-card[data-theme-id="chibiAcademy"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(page.locator('.emotion-preview-card svg.avatar-chibi')).toHaveCount(6)
    const modalOverflow = await page.evaluate(() => {
      const modal = document.querySelector('.modal') as Element
      const rect = modal.getBoundingClientRect()
      return [...document.querySelectorAll('.modal-body button, .modal-body .theme-card, .modal-body .toggle')]
        .filter((element) => {
          const box = element.getBoundingClientRect()
          return box.width > 0 && (box.left < rect.left - 1 || box.right > rect.right + 1)
        })
        .map((element) => element.className)
    })
    expect(modalOverflow).toEqual([])
    await closeSettings(page)

    await expect(page.locator('.decor-classic')).toHaveCSS('display', 'none')
    await expect(page.locator('.decor-field')).toHaveCSS('display', 'none')
    await expect(page.locator('.piece.face-up').first()).toHaveCSS('border-radius', '12px')
    const chibiPlayerPieceFill = await page
      .locator('.piece.face-up.owner-0')
      .first()
      .evaluate((element) => getComputedStyle(element).backgroundImage)
    // 玩家棋子改用草绿色调，避开青蓝铁路色相
    expect(chibiPlayerPieceFill).toContain('rgb(51, 143, 63)')
    expect(chibiPlayerPieceFill).not.toContain('rgb(15, 143, 115)')
    const pieceLabelStyle = await page
      .locator('.piece.face-up .piece-label')
      .first()
      .evaluate((element) => {
        const style = getComputedStyle(element)
        return { fontFamily: style.fontFamily, fontSize: style.fontSize }
      })
    expect(pieceLabelStyle.fontFamily).toContain('KaiTi')
    expect(pieceLabelStyle.fontSize).toBe('15px')
    await expect(page.locator('.board-svg .rails path').first()).toHaveCSS('stroke', 'rgb(44, 142, 168)')
    await expect(page.locator('.piece.face-down[class*="type-"]')).toHaveCount(0)
    await expect(page.locator('.player-card svg.avatar-chibi')).toHaveCount(4)
    await expect(page.locator('.player-card.pos-1')).toHaveCSS('width', '168px')
    await expect(page.locator('.player-card.pos-3')).toHaveCSS('width', '162px')
    await expect(page.locator('.alliance-emblem').first()).toHaveCSS('width', '32px')
    await expect(page.locator('.alliance-emblem.team-1').first()).toHaveCSS(
      'background-image',
      'linear-gradient(rgb(91, 168, 239) 0%, rgb(45, 94, 174) 100%)',
    )
    await expect(page.locator('.player-card svg.avatar-chibi').first()).toHaveAttribute(
      'data-avatar-style',
      'chibi',
    )

    await page.reload()
    await expect(html).toHaveAttribute('data-theme', 'chibiAcademy')
    await expect(page.locator('.player-card svg.avatar-chibi')).toHaveCount(4)
})

test('Q 版联机空位角色卡使用浅青磨砂底且场景不显示白色半圆弧装饰', async ({ page }) => {
  await page.goto('/')
  await openVisualSettings(page)
  await page.locator('.theme-card[data-theme-id="chibiAcademy"]').click()
  await closeSettings(page)

  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: /联机对战/ }).click()
  await expect(page.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await page.getByPlaceholder('输入昵称').fill('空位检查')
  await page.getByRole('button', { name: '创建房间' }).click()
  await expect(page.locator('.room-code b')).toBeVisible()
  await page.locator('.modal-close').click()

  await expect(page.locator('.player-card.empty-player')).toHaveCount(3)
  // 主题切换后边框颜色有过渡动画，等待其稳定到目标值再采样，避免采到过渡中间帧的色值舍入差异
  await expect
    .poll(() =>
      page
        .locator('.player-card.empty-player')
        .first()
        .evaluate((card) => getComputedStyle(card).borderColor),
    )
    .toBe('rgba(64, 143, 168, 0.52)')
  const report = await page.evaluate(() => {
    const scene = document.querySelector('.scene') as Element
    const cards = [...document.querySelectorAll('.player-card.empty-player')].map((card) => {
      const style = getComputedStyle(card)
      const aura = card.querySelector('.card-aura')
      return {
        backgroundImage: style.backgroundImage,
        borderColor: style.borderColor,
        auraDisplay: aura ? getComputedStyle(aura).display : null,
        textColor: getComputedStyle(card.querySelector('.empty-seat-text') as Element).color,
      }
    })
    return { sceneBg: getComputedStyle(scene).backgroundImage, cards }
  })

  // 场景背景只保留椭圆底色，不再有白色气泡圆片从计分牌 / 棋盘后露出半弧
  expect(report.sceneBg).not.toContain('255, 255, 255')
  for (const card of report.cards) {
    expect(card.backgroundImage).toContain('rgba(228, 246, 250, 0.86)')
    expect(card.backgroundImage).not.toContain('rgba(255, 253, 243, 0.72)')
    expect(card.borderColor).toBe('rgba(64, 143, 168, 0.52)')
    expect(card.auraDisplay).toBe('none')
    expect(card.textColor).toBe('rgb(48, 95, 117)')
  }
})

test('水墨军阵主题即时生效并刷新保留：宣纸棋盘、墨色线路、印章棋子与国画角色', async ({ page }) => {
  await page.goto('/')
  await openVisualSettings(page)
  await expect(page.locator('.theme-card')).toHaveCount(4)
  await page.locator('.theme-card[data-theme-id="inkLegion"]').click()

  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'inkLegion')
  await expect(page.locator('.theme-card[data-theme-id="inkLegion"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.locator('.emotion-preview-card svg.avatar-ink')).toHaveCount(6)
  const modalOverflow = await page.evaluate(() => {
    const modal = document.querySelector('.modal') as Element
    const rect = modal.getBoundingClientRect()
    return [...document.querySelectorAll('.modal-body button, .modal-body .theme-card, .modal-body .toggle')]
      .filter((element) => {
        const box = element.getBoundingClientRect()
        return box.width > 0 && (box.left < rect.left - 1 || box.right > rect.right + 1)
      })
      .map((element) => element.className)
  })
  expect(modalOverflow).toEqual([])
  await closeSettings(page)

  await expect(page.locator('.decor-classic')).toHaveCSS('display', 'none')
  await expect(page.locator('.decor-field')).toHaveCSS('display', 'none')
  await expect(page.locator('.board-emblem')).toHaveCSS('display', 'none')
  const boardBackground = await page
    .locator('.board')
    .evaluate((element) => getComputedStyle(element).backgroundImage)
  expect(boardBackground).toContain('repeating-linear-gradient')
  expect(boardBackground).toContain('linear-gradient')
  await expect(page.locator('.board-svg .rails path').first()).toHaveCSS('stroke', 'rgb(56, 51, 43)')
  await expect(page.locator('.board-svg .roads line[stroke="#9ec473"]').first()).toHaveCSS(
    'stroke',
    'rgb(93, 85, 72)',
  )

  await expect(page.locator('.piece.face-up').first()).toHaveCSS('border-radius', '5px')
  await expect(page.locator('.piece.face-up').first()).toHaveCSS('border-color', 'rgb(77, 23, 17)')
  const pieceLabelStyle = await page
    .locator('.piece.face-up .piece-label')
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element)
      return { fontFamily: style.fontFamily, color: style.color }
    })
  expect(pieceLabelStyle.fontFamily).toContain('KaiTi')
  expect(pieceLabelStyle.color).toBe('rgb(255, 248, 232)')
  await expect(page.locator('.piece.face-up .piece-glyph').first()).toBeVisible()
  await expect(page.locator('.piece.face-down[class*="type-"]')).toHaveCount(0)
  await expect(page.locator('.piece.face-down .piece-label')).toHaveCount(0)
  await expect(page.locator('.piece.face-down .piece-glyph')).toHaveCount(0)

  await expect(page.locator('.player-card svg.avatar-ink')).toHaveCount(4)
  await expect(page.locator('.player-card svg.avatar-ink').first()).toHaveAttribute(
    'data-avatar-style',
    'ink',
  )
  await expect(page.locator('.alliance-emblem').first()).toHaveCSS('width', '30px')
  await expect(page.locator('.alliance-emblem').first()).toHaveCSS('border-radius', '5px')
  await expect(page.locator('.alliance-emblem').first()).toHaveCSS(
    'background-image',
    'linear-gradient(rgb(177, 70, 52) 0%, rgb(139, 47, 35) 100%)',
  )

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'inkLegion')
  await expect(page.locator('.player-card svg.avatar-ink')).toHaveCount(4)
})

test('高对比度模式下水墨棋子保持深底浅字，Q版压暗面板且主题文字清晰', async ({ page }) => {
  await page.goto('/')
  await openVisualSettings(page)
  await page.locator('.theme-card[data-theme-id="inkLegion"]').click()
  await page.locator('.toggle', { hasText: '高对比度' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-high-contrast', 'true')
  await closeSettings(page)

  const inkPiece = page
    .locator('.piece.face-up:not(.type-commander):not(.type-armyCommander)')
    .first()
  await expect(inkPiece).toHaveCSS('border-color', 'rgb(77, 23, 17)')
  const inkBackground = await inkPiece.evaluate((element) => getComputedStyle(element).backgroundImage)
  expect(inkBackground).toContain('rgb(196, 60, 43)')
  await expect(inkPiece.locator('.piece-label')).toHaveCSS('color', 'rgb(255, 253, 245)')
  const inkShadow = await inkPiece
    .locator('.piece-label')
    .evaluate((element) => getComputedStyle(element).textShadow)
  expect(inkShadow).toContain('rgb(0, 0, 0)')

  await openVisualSettings(page)
  await page.locator('.theme-card[data-theme-id="chibiAcademy"]').click()
  const modalBackground = await page
    .locator('.modal')
    .evaluate((element) => getComputedStyle(element).backgroundImage)
  expect(modalBackground).toContain('rgb(29, 99, 130)')
  await expect(page.locator('.game-subtitle')).toHaveCSS('color', 'rgb(35, 76, 97)')
  await expect(page.locator('.theme-card[data-theme-id="chibiAcademy"]')).toHaveCSS(
    'background-image',
    'linear-gradient(160deg, rgb(34, 95, 124), rgb(20, 63, 87))',
  )
  const activeSegment = page.locator('.segmented button.active').first()
  await expect(activeSegment).toHaveCSS('color', 'rgb(65, 37, 6)')
  const activeSegmentBg = await activeSegment.evaluate(
    (element) => getComputedStyle(element).backgroundImage,
  )
  expect(activeSegmentBg).toContain('rgb(255, 226, 138)')
})

test('四种主题下攻击大子被吃与同归于尽均使用统一的最后一步红框', async ({ page }) => {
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
        colorBlindAssist: false,
        animationLevel: 'full',
        battleFxLevel: 'simple',
        lowPerformanceMode: false,
        battleResultCard: false,
        battleRuleHints: false,
        theme: 'classic',
        pieceSkin: 'theme',
        materialTexture: true,
        avatarAnimate: false,
        showMovedMarker: false,
        uiScale: 1,
        pieceFontSize: 'medium',
        highContrast: false,
        volumes: { move: 1, battle: 1, countdown: 1 },
      }),
    )
  })
  await page.goto('/')
  await completeHotseatSetup(page)

  const prepareAttack = async (scenario: 'attacked' | 'bothDie', captureFlash = false) => {
    await page.evaluate(async (kind) => {
      const mod = await import('/src/store/gameStore.ts')
      const state = mod.useJunqi.getState()
      if (!state.game) throw new Error('当前没有可用的对局棋盘')
      const game = structuredClone(state.game)
      game.board['h0-5-2'] = {
        id: 'last-move-attacker',
        type: kind === 'bothDie' ? 'bomb' : 'platoonCommander',
        owner: 0,
      }
      game.board['k2-1'] = {
        id: 'last-move-defender',
        type: 'regimentCommander',
        owner: 1,
      }
      game.turn = 0
      game.moveCount = 0
      game.noCaptureMoves = 0
      game.eliminated = { 0: false, 1: false, 2: false, 3: false }
      game.revealedFlags = { 0: false, 1: false, 2: false, 3: false }
      game.winner = null
      game.lastMove = null
      game.record = null
      mod.useJunqi.setState({
        stage: 'play',
        game: structuredClone(game),
        timeline: [structuredClone(game)],
        handoff: null,
        selected: null,
        legalTargets: [],
        marks: {},
        perspective: 0,
        replayIndex: null,
        autoPlay: false,
        modal: 'none',
        effect: null,
        paused: false,
      })
    }, scenario)
    if (captureFlash) {
      await page.evaluate(() => {
        const holder = window as unknown as {
          __flashCapture?: Promise<{ ring: string; piece: string }>
        }
        holder.__flashCapture = new Promise((resolve, reject) => {
          const started = performance.now()
          const timer = window.setInterval(() => {
            const ring = document.querySelector('.piece.last-move-flash .piece-last-move-ring')
            if (ring) {
              window.clearInterval(timer)
              resolve({
                ring: getComputedStyle(ring).animationName,
                piece: getComputedStyle(ring.parentElement!).animationName,
              })
            } else if (performance.now() - started > 2500) {
              window.clearInterval(timer)
              reject(new Error('last-move-flash 未出现'))
            }
          }, 5)
        })
      })
    }
    await page.locator('button.node-hit[data-node="h0-5-2"]').click()
    await expect(page.locator('.move-marker').first()).toBeVisible()
    await page.locator('button.node-hit[data-node="k2-1"]').click()
    if (captureFlash) {
      return await page.evaluate(async () => {
        const holder = window as unknown as {
          __flashCapture?: Promise<{ ring: string; piece: string }>
        }
        return await holder.__flashCapture
      })
    }
    return undefined
  }

  const themes = [
    { id: 'classic', radius: '4px' },
    { id: 'fieldHQ', radius: '3px' },
    { id: 'chibiAcademy', radius: '12px' },
    { id: 'inkLegion', radius: '5px' },
  ] as const

  for (const theme of themes) {
    await openVisualSettings(page)
    await page.locator(`.theme-card[data-theme-id="${theme.id}"]`).click()
    await closeSettings(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.id)

    // 攻击比自己大的棋子被吃：防守方棋子直接复用移动 / 吃子的同款红框，不再绘制独立方框
    const flashAnimations = await prepareAttack('attacked', true)
    expect(flashAnimations).toEqual({ ring: 'lastMovePieceFlash', piece: 'none' })
    const targetPiece = page.locator('.piece.last-move-settled')
    await expect(targetPiece).toHaveCount(1, { timeout: 2500 })
    await expect(targetPiece).toHaveAttribute('data-node', 'k2-1')
    await expect(page.locator('.last-move-frame')).toHaveCount(0)
    const targetStyle = await targetPiece.evaluate((element) => {
      const style = getComputedStyle(element)
      return { borderRadius: style.borderRadius, boxShadow: style.boxShadow }
    })
    expect(targetStyle.borderRadius).toBe(theme.radius)
    expect(targetStyle.boxShadow).toContain('rgb(255, 50, 38)')

    // 同归于尽：目标格为空，用同圆角、同外描边规则的空位红框
    await prepareAttack('bothDie')
    const emptyFrame = page.locator('.last-move-frame')
    await expect(emptyFrame).toHaveCount(1)
    await expect(page.locator('.piece.last-move-settled')).toHaveCount(0)
    const frameStyle = await emptyFrame.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        borderRadius: style.borderRadius,
        boxShadow: style.boxShadow,
        animationName: style.animationName,
      }
    })
    expect(frameStyle.borderRadius).toBe(theme.radius)
    expect(frameStyle.boxShadow).not.toBe('none')
    expect(frameStyle.boxShadow).toContain('0px 0px 0px')
    expect(frameStyle.animationName).toBe('lastMoveFrameFlash')
  }
})

test.describe('移动端水墨军阵', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })

  test('水墨军阵移动端棋盘不横向溢出，角色、棋子与设置页可用', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'junqi.settings.v2',
        JSON.stringify({
          mode: 'hotseat',
          visibility: 'dark',
          wordMode: 'two',
          sound: true,
          autoRotate: true,
          aiDifficulty: 'heuristic',
          aiTimeBudgetMs: 800,
          colorBlindAssist: false,
          animationLevel: 'full',
          battleFxLevel: 'full',
          lowPerformanceMode: false,
          battleResultCard: true,
          battleRuleHints: false,
          theme: 'inkLegion',
          pieceSkin: 'theme',
          materialTexture: true,
          avatarAnimate: true,
          showMovedMarker: false,
          uiScale: 1,
          pieceFontSize: 'medium',
          highContrast: false,
          volumes: { move: 1, battle: 1, countdown: 1 },
        }),
      )
    })
    await page.goto('/')
    await expect(page.locator('.scene.mobile')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'inkLegion')
    await expect(page.locator('.player-card svg.avatar-ink')).toHaveCount(4)
    await expect(page.locator('.piece.face-up').first()).toHaveCSS('border-radius', '5px')
    await expect(page.locator('.piece.face-down[class*="type-"]')).toHaveCount(0)

    const metrics = await page.evaluate(() => {
      const shell = document.querySelector('.board-shell') as Element
      const board = document.querySelector('.board') as Element
      const shellRect = shell.getBoundingClientRect()
      const boardRect = board.getBoundingClientRect()
      return {
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        shell: [shellRect.left, shellRect.right],
        board: [boardRect.left, boardRect.right],
      }
    })
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth)
    expect(metrics.board[0]).toBeGreaterThanOrEqual(metrics.shell[0] - 1)
    expect(metrics.board[1]).toBeLessThanOrEqual(metrics.shell[1] + 1)

    await openVisualSettings(page)
    await expect(page.locator('.theme-card')).toHaveCount(4)
    await expect(page.locator('.theme-card[data-theme-id="inkLegion"]')).toContainText('水墨军阵')
    await expect(page.locator('.emotion-preview-card svg.avatar-ink')).toHaveCount(6)
    const paletteCount = await page.locator('.theme-palette span').count()
    expect(paletteCount).toBe(20)
    const modalOverflow = await page.evaluate(() => {
      const modal = document.querySelector('.modal') as Element
      const rect = modal.getBoundingClientRect()
      return [...document.querySelectorAll('.modal-body button, .modal-body .theme-card, .modal-body .toggle')]
        .filter((element) => {
          const box = element.getBoundingClientRect()
          return box.width > 0 && (box.left < rect.left - 1 || box.right > rect.right + 1)
        })
        .map((element) => element.className)
    })
    expect(modalOverflow).toEqual([])
  })
})