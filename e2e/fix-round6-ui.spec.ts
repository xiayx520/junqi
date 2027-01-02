// 第六轮发散缺陷修复 WP2（UI / 交互 / 无障碍 / 响应式）定向回归：
// U1 弹窗内 Toast 可见、U2 二次确认防双击、U3 布局删除确认、U4 房间码清洗、
// U5 移动端触控目标 ≥24px、U6 横屏复盘工具栏、U7/U8 焦点回返、
// U9 昵称可访问名称、U10 棋盘 aria 状态与播报、U11 方向键邻居。
import { expect, test, type Page } from '@playwright/test'

const storeToast = async (page: Page) =>
  page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    return mod.useJunqi.getState().toast
  })

/** 按既有 game.spec 的方式完成四家调度进入对局 */
async function enterPlay(page: Page) {
  for (let seat = 0; seat < 4; seat += 1) {
    await page.getByRole('button', { name: '完成调度' }).click()
    if (seat < 3) {
      await expect(page.locator('.handoff')).toBeVisible()
      await page.getByRole('button', { name: '我已准备好' }).click()
    }
  }
  const ready = page.getByRole('button', { name: '我已准备好' })
  if (await ready.isVisible().catch(() => false)) await ready.click()
  await expect(page.getByRole('button', { name: '跳过' })).toBeVisible()
}

/** 布阵阶段交换两枚棋子，改变当前阵型 */
async function swapTwoSetupPieces(page: Page) {
  const ids = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    return Object.keys(state.layouts[state.setupSeat]).slice(0, 2)
  })
  await page.locator(`.node-hit[data-node="${ids[0]}"]`).click()
  await page.locator(`.node-hit[data-node="${ids[1]}"]`).click()
}

async function saveLayout(page: Page, name: string) {
  await page.getByRole('button', { name: '布局管理' }).click()
  await page.getByPlaceholder('给当前阵型起个名字').fill(name)
  await page.getByRole('button', { name: '保存当前布阵' }).click()
  await expect(page.locator(`.layout-row`, { hasText: name })).toBeVisible()
}

test('U5 移动端落点触控目标 ≥24px 且按最近落点命中', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')

  const minSide = await page.evaluate(() => {
    const hits = [...document.querySelectorAll('.node-hit')]
    return Math.min(...hits.map((node) => Math.min(node.getBoundingClientRect().width, node.getBoundingClientRect().height)))
  })
  expect(minSide).toBeGreaterThanOrEqual(24)

  // 热区重叠时按最近落点中心重映射：在 h0-0-0 中心偏右 2px（仍在其原 44px 命中圆内）
  // 落点，未重映射的旧实现会因 DOM 顺序命中右侧相邻节点
  const centers = await page.evaluate(() => {
    const rect = (id: string) => {
      const node = document.querySelector(`.node-hit[data-node="${id}"]`)
      const box = node!.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    return { a: rect('h0-0-0'), b: rect('h0-0-1') }
  })
  await page.mouse.click(centers.a.x + 2, centers.a.y)
  const selected = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    return mod.useJunqi.getState().setupSelected
  })
  expect(selected).toBe('h0-0-0')
})

test('U5 375×667 触控目标 ≥24px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.goto('/')
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')
  const minSide = await page.evaluate(() => {
    const hits = [...document.querySelectorAll('.node-hit')]
    return Math.min(...hits.map((node) => Math.min(node.getBoundingClientRect().width, node.getBoundingClientRect().height)))
  })
  expect(minSide).toBeGreaterThanOrEqual(24)
})

test('U6 横屏 667×375 复盘工具栏无横向裁切', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 })
  await page.goto('/')
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.setState({ stage: 'end', replayIndex: 0 })
  })
  await expect(page.locator('.step-panel')).toBeVisible()

  const metrics = await page.evaluate(() => {
    const controls = document.querySelector('.step-controls')!
    const next = [...document.querySelectorAll('.step-arrow')].at(-1)!
    const footer = document.querySelector('.mobile-footer')!
    const nextBox = next.getBoundingClientRect()
    return {
      controlsOverflow: controls.scrollWidth - controls.clientWidth,
      footerOverflowX: footer.scrollWidth - footer.clientWidth,
      nextRight: nextBox.right,
      viewport: window.innerWidth,
    }
  })
  expect(metrics.controlsOverflow).toBeLessThanOrEqual(0)
  expect(metrics.footerOverflowX).toBeLessThanOrEqual(0)
  expect(metrics.nextRight).toBeLessThanOrEqual(metrics.viewport)
})

test('U1 弹窗打开时 Toast 可见（toast-modal-open）', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '联机大厅' }).click()
  await expect(page.locator('.modal')).toBeVisible()
  await page.getByPlaceholder('输入昵称').fill('')
  await page.getByRole('button', { name: '创建房间' }).click()

  const toast = page.locator('.toast')
  await expect(toast).toContainText('请先输入昵称')
  await expect(toast).toHaveClass(/toast-modal-open/)
  await expect(toast).toBeVisible()
  // 等待 200ms 入场动画结束后完全可见
  await expect(toast).toHaveCSS('opacity', '1')
})

test('U4 房间码输入实时清洗', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '联机大厅' }).click()
  await page.getByPlaceholder('输入昵称').fill('测试员')
  const code = page.getByPlaceholder('输入 4 位房间码')
  await code.pressSequentially('ab cd')
  await expect(code).toHaveValue('ABCD')
  await code.fill(' a-b! ')
  await expect(code).toHaveValue('AB')
})

test('U9 设置弹窗昵称输入框有可访问名称', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '设置' }).click()
  await expect(page.locator('.name-editor input')).toHaveCount(4)
  const labels = await page.evaluate(() =>
    [...document.querySelectorAll('.name-editor input')].map((input) => input.getAttribute('aria-label')),
  )
  for (const label of labels) {
    expect(label, '昵称输入框应带席位可访问名称').toBeTruthy()
    expect(label!.length).toBeGreaterThan(0)
  }
  expect(labels.some((label) => label!.includes('下方'))).toBe(true)
})

test('U2a 重置全部战绩：双击不能绕过二次确认', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '设置' }).click()
  const reset = page.getByRole('button', { name: '重置全部战绩' })
  await reset.dblclick()
  expect(await storeToast(page)).not.toBe('战绩已重置')
  await expect(page.getByRole('button', { name: '再次点击确认重置' })).toBeVisible()
  await page.waitForTimeout(450)
  await page.getByRole('button', { name: '再次点击确认重置' }).click()
  await expect(page.locator('.toast')).toContainText('战绩已重置')
  const scores = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    return mod.useJunqi.getState().profiles.map((profile) => profile.score)
  })
  expect(scores).toEqual([0, 0, 0, 0])
})

test('U2b 重置本地收藏：双击不能绕过二次确认', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: '角色与收藏' }).click()
  const reset = page.getByRole('button', { name: '重置本地收藏' })
  await reset.dblclick()
  expect(await storeToast(page)).not.toBe('本地收藏已重置')
  await expect(page.getByRole('button', { name: '再次点击确认重置收藏' })).toBeVisible()
  await page.waitForTimeout(450)
  await page.getByRole('button', { name: '再次点击确认重置收藏' }).click()
  await expect(page.locator('.toast')).toContainText('本地收藏已重置')
})

test('U2c+U3 布局覆盖 / 删除：双击绕不过，删除需确认', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')
  await saveLayout(page, '覆盖测试')

  // 改变当前阵型
  await page.getByRole('button', { name: '关闭' }).click()
  await swapTwoSetupPieces(page)
  await page.getByRole('button', { name: '布局管理' }).click()

  // U2c：双击「覆盖保存」不得直接覆盖
  await page.getByRole('button', { name: '覆盖保存' }).first().dblclick()
  expect(await storeToast(page)).not.toContain('已用当前阵型覆盖')
  await expect(page.locator('.layout-confirm-text')).toContainText('用当前阵型覆盖')
  await page.waitForTimeout(450)
  await page.getByRole('button', { name: '确认覆盖' }).click()
  await expect(page.locator('.toast')).toContainText('已用当前阵型覆盖「覆盖测试」')

  // U3：单击「删除」先出现确认且不删除；冷却期内点「确认删除」不执行，冷却后生效
  const layoutsCount = () =>
    page.evaluate(async () => {
      const mod = await import('/src/store/gameStore.ts')
      return mod.useJunqi.getState().savedLayouts.length
    })
  expect(await layoutsCount()).toBe(1)
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.locator('.layout-confirm-text')).toContainText('确认删除')
  expect(await layoutsCount()).toBe(1)
  // 双击手势内（冷却期内）的「确认删除」点击不执行，布局仍在
  await page.getByRole('button', { name: '确认删除' }).click()
  expect(await layoutsCount()).toBe(1)
  await expect(page.locator('.layout-confirm-text')).toContainText('确认删除')
  await page.waitForTimeout(450)
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(page.locator('.layout-confirm-text')).toHaveCount(0)
  expect(await layoutsCount()).toBe(0)
})

test('U8 布局重命名 Escape 取消后焦点回到「重命名」按钮', async ({ page }) => {
  await page.goto('/')
  await saveLayout(page, '布局A')
  await page.locator('.layout-row', { hasText: '布局A' }).getByRole('button', { name: '重命名' }).click()
  const renameInput = page.locator('.layout-rename input')
  await expect(renameInput).toBeVisible()
  await renameInput.press('Escape')
  await expect(renameInput).toHaveCount(0)
  const focused = await page.evaluate(() => ({
    text: document.activeElement?.textContent?.trim(),
    tag: document.activeElement?.tagName,
  }))
  expect(focused.tag).toBe('BUTTON')
  expect(focused.text).toBe('重命名')
})

test('U8 最近对局重命名 Escape 取消后焦点回到「重命名」按钮', async ({ page }) => {
  await page.goto('/')
  await enterPlay(page)
  // 构造满足 20 步限制的正常结算，自动收录一条最近对局
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    const game = structuredClone(state.game)
    game!.moveCount = 25
    game!.turn = 0
    game!.winner = null
    game!.eliminated = { 0: false, 1: false, 2: true, 3: false }
    mod.useJunqi.setState({ game, handoff: null })
    mod.useJunqi.getState().surrender()
  })
  await expect(page.locator('.modal')).toBeVisible()
  await page.locator('.modal').getByRole('button', { name: '最近对局' }).click()
  const row = page.locator('.replay-row').first()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '重命名' }).click()
  const renameInput = row.locator('input[aria-label="对局名称"]')
  await expect(renameInput).toBeVisible()
  await renameInput.press('Escape')
  await expect(renameInput).toHaveCount(0)
  const focused = await page.evaluate(() => ({
    text: document.activeElement?.textContent?.trim(),
    tag: document.activeElement?.tagName,
  }))
  expect(focused.tag).toBe('BUTTON')
  expect(focused.text).toBe('重命名')
})

test('U7 快捷表情浮层焦点管理', async ({ page }) => {
  await page.goto('/')
  await enterPlay(page)
  const toggle = page.getByRole('button', { name: '快捷表情' })
  await toggle.click()
  const panel = page.locator('.quick-chat-panel')
  await expect(panel).toBeVisible()
  let active = await page.evaluate(() => document.activeElement?.className)
  expect(active).toContain('quick-chat-panel')

  // Escape 关闭后焦点回到触发按钮
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  active = await page.evaluate(() => document.activeElement?.className)
  expect(active).toContain('quick-chat-toggle')

  // 发送表情后同样回到触发按钮
  await toggle.click()
  await page.locator('.quick-emoji-row button').first().click()
  await expect(panel).toHaveCount(0)
  active = await page.evaluate(() => document.activeElement?.className)
  expect(active).toContain('quick-chat-toggle')
  await expect(page.locator('.toast')).toBeVisible()
})

test('U10+U11 键盘选子 aria 状态、live 播报与方向键邻居', async ({ page }) => {
  await page.goto('/')
  await enterPlay(page)

  // 找一枚有合法落子的己方棋子并点击选中
  const candidates = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    const turn = state.game?.turn
    return Object.entries(state.game?.board ?? {})
      .filter(([id, piece]) => piece && piece.owner === turn && id.startsWith('h0'))
      .map(([id]) => id)
  })
  let selectedId: string | null = null
  for (const nodeId of candidates) {
    await page.locator(`.node-hit[data-node="${nodeId}"]`).click()
    const legal = await page.evaluate(async () => {
      const mod = await import('/src/store/gameStore.ts')
      return mod.useJunqi.getState().legalTargets.length
    })
    if (legal > 0) {
      selectedId = nodeId
      break
    }
  }
  expect(selectedId).toBeTruthy()

  const selectedButton = page.locator(`.node-hit[data-node="${selectedId!}"]`)
  await expect(selectedButton).toHaveAttribute('aria-pressed', 'true')
  await expect(selectedButton).toHaveAttribute('aria-label', /已选中/)

  // 可落子状态暴露到 aria-label，移动标记为纯装饰
  const legalTargetLabels = await page.evaluate(() =>
    [...document.querySelectorAll('.node-hit[aria-label*="可落子"]')].length,
  )
  expect(legalTargetLabels).toBeGreaterThan(0)
  const markersHidden = await page.evaluate(() =>
    [...document.querySelectorAll('.move-marker')].map((node) => node.getAttribute('aria-hidden')),
  )
  expect(markersHidden.length).toBeGreaterThan(0)
  expect(markersHidden.every((value) => value === 'true')).toBe(true)

  // live region 播报选中结果
  const announcement = await page.evaluate(() => {
    const regions = [...document.querySelectorAll('[role="status"][aria-live="polite"]')]
    return regions.map((node) => node.textContent ?? '').join('|')
  })
  expect(announcement).toContain('已选中')
  expect(announcement).toContain('可落子')

  // U11：边缘按无邻居方向保持原地，反方向一格仍可到达
  await page.locator('.node-hit[data-node="h0-0-0"]').focus()
  await page.keyboard.press('ArrowLeft')
  expect(await page.evaluate(() => document.activeElement?.getAttribute('data-node'))).toBe('h0-0-0')
  await page.keyboard.press('ArrowRight')
  expect(await page.evaluate(() => document.activeElement?.getAttribute('data-node'))).toBe('h0-0-1')
})
