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
  await expect(page.locator('.theme-card')).toHaveCount(3)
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
        volumes: { music: 1, move: 1, battle: 1, countdown: 1 },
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

test('左右两家明棋徽记随视角旋转，停在各自视角的右上角', async ({ page }) => {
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
        volumes: { music: 1, move: 1, battle: 1, countdown: 1 },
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
      const p = piece.getBoundingClientRect()
      const g = glyph.getBoundingClientRect()
      return {
        dx: (g.left + g.right) / 2 - (p.left + p.right) / 2,
        dy: (g.top + g.bottom) / 2 - (p.top + p.bottom) / 2,
        transform: getComputedStyle(glyph).transform,
      }
    }
    return {
      left: read('.piece.owner-3.face-up'),
      right: read('.piece.owner-1.face-up'),
    }
  })

  // 左家视角的右上角 = 屏幕右下角，文字顺时针旋转；右家视角的右上角 = 屏幕左上角，文字逆时针旋转
  expect(marks.left.dx).toBeGreaterThan(0)
  expect(marks.left.dy).toBeGreaterThan(0)
  expect(marks.left.transform).not.toBe('none')
  expect(marks.right.dx).toBeLessThan(0)
  expect(marks.right.dy).toBeLessThan(0)
  expect(marks.right.transform).not.toBe('none')
})

test.describe('移动端野战指挥所', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })

  test('主题生效时棋盘不横向溢出，移动端装饰降级且设置页两张主题卡可读', async ({ page }) => {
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
          volumes: { music: 1, move: 1, battle: 1, countdown: 1 },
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
    await expect(page.locator('.theme-card')).toHaveCount(3)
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
    await expect(page.locator('.theme-card')).toHaveCount(3)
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