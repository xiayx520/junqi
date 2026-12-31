import { expect, test, type Page } from '@playwright/test'

const AUTOSAVE_KEY = 'junqi.autosave.v1'

interface SavedSummary {
  paused: boolean
  mode: string
  game: { moveCount: number; turn: number; winner: unknown }
  timeline: unknown[]
  replayEvents: unknown[]
  marks: Record<string, string>
}

async function readSave(page: Page): Promise<SavedSummary | null> {
  const raw = await page.evaluate((key) => localStorage.getItem(key), AUTOSAVE_KEY)
  return raw ? (JSON.parse(raw) as SavedSummary) : null
}

async function startHotseat(page: Page) {
  await page.goto('/')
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

async function moveFirstPiece(page: Page) {
  await page.locator('.node-hit[data-node="h0-5-1"]').click()
  await expect(page.locator('.move-marker').first()).toBeVisible()
  await page.locator('.node-hit[data-node="h0-4-1"]').click()
  await expect(page.locator('.piece.face-up[data-node="h0-4-1"]')).toBeVisible()
  await expect(page.locator('.piece[data-node="h0-5-1"]')).toHaveCount(0)
}

async function startAiGame(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: /单机对战/ }).click()
  await page.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: '完成调度' }).click()
  await expect(page.locator('.mode-chip', { hasText: '单机对战' })).toBeVisible()
}

test('热座对局自动存档，刷新后可继续或放弃', async ({ page }) => {
  await startHotseat(page)
  await moveFirstPiece(page)
  await expect.poll(async () => (await readSave(page))?.game.moveCount ?? 0).toBeGreaterThanOrEqual(1)

  const saved = await readSave(page)
  expect(saved?.mode).toBe('hotseat')
  expect(saved?.timeline.length).toBeGreaterThanOrEqual(2)
  expect(saved?.marks).toEqual({})

  await page.reload()
  await expect(page.getByRole('heading', { name: '继续上局' })).toBeVisible()
  await expect(page.locator('.resume-summary')).toContainText('本地四人热座')
  await page.getByRole('button', { name: '继续上局' }).click()
  await expect(page.locator('.mode-chip', { hasText: '本地四人' })).toBeVisible()
  await expect(page.locator('.piece.face-up[data-node="h0-4-1"]')).toBeVisible()
  await expect(page.locator('.piece[data-node="h0-5-1"]')).toHaveCount(0)
  await expect(page.locator('.pause-chip')).toHaveText('暂停')

  await page.reload()
  await expect(page.getByRole('heading', { name: '继续上局' })).toBeVisible()
  await page.getByRole('button', { name: '放弃并新开一局' }).click()
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')
  expect(await readSave(page)).toBeNull()

  await page.reload()
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')
  await expect(page.getByRole('heading', { name: '继续上局' })).toHaveCount(0)
})

test('单机本地暂停冻结计时与 AI，恢复后 AI 只走一步', async ({ page }) => {
  await startAiGame(page)
  await page.getByRole('button', { name: '跳过' }).click()
  await page.locator('.pause-chip').click()
  await expect(page.locator('.board-paused')).toBeVisible()
  await expect(page.locator('.turn-clock')).toContainText('已暂停')
  await expect(page.locator('.pause-chip')).toHaveText('继续对局')

  await expect.poll(async () => (await readSave(page))?.paused ?? false).toBe(true)
  const pausedSave = await readSave(page)
  expect(pausedSave?.game.turn).toBe(1)
  expect(pausedSave?.paused).toBe(true)
  const frozenMoveCount = pausedSave?.game.moveCount ?? -1
  const frozenTimeline = pausedSave?.timeline.length ?? -1
  const frozenClock = await page.locator('.turn-clock').innerText()

  // 暂停期间 AI 不应落子，剩余计时也不走
  await page.waitForTimeout(1900)
  expect(await page.locator('.turn-clock').innerText()).toBe(frozenClock)
  const stillPaused = await readSave(page)
  expect(stillPaused?.game.moveCount).toBe(frozenMoveCount)
  expect(stillPaused?.timeline.length).toBe(frozenTimeline)

  // 刷新后保持暂停状态，恢复后点击继续才重新调度 AI
  await page.reload()
  await expect(page.getByRole('heading', { name: '继续上局' })).toBeVisible()
  await expect(page.locator('.resume-summary')).toContainText('已暂停')
  await page.getByRole('button', { name: '继续上局' }).click()
  await expect(page.locator('.board-paused')).toBeVisible()
  await expect(page.locator('.pause-chip')).toHaveText('继续对局')
  await page.waitForTimeout(1800)
  expect((await readSave(page))?.game.moveCount).toBe(frozenMoveCount)

  await page.locator('.pause-chip').click()
  await expect(page.locator('.board-paused')).toHaveCount(0)
  await expect
    .poll(async () => (await readSave(page))?.game.moveCount ?? -1, { timeout: 8000 })
    .toBeGreaterThan(frozenMoveCount)

  const afterResume = await readSave(page)
  expect((afterResume?.game.moveCount ?? 0) - frozenMoveCount).toBe(1)
  expect(afterResume?.timeline.length).toBe(frozenTimeline + 1)
  expect(afterResume?.paused).toBe(false)

  // 下一步 AI 同样可以立刻暂停，不应在暂停期间继续走子
  await page.locator('.pause-chip').click()
  await expect(page.locator('.board-paused')).toBeVisible()
  const secondPause = await readSave(page)
  const secondMoveCount = secondPause?.game.moveCount ?? -1
  await page.waitForTimeout(1900)
  expect((await readSave(page))?.game.moveCount).toBe(secondMoveCount)
})

test('联机模式启动不弹本地续局提示，也不显示本地暂停按钮', async ({ page }) => {
  await startHotseat(page)
  await moveFirstPiece(page)
  await expect.poll(async () => (await readSave(page))?.game.moveCount ?? 0).toBeGreaterThanOrEqual(1)
  const localSaveRaw = await page.evaluate((key) => localStorage.getItem(key), AUTOSAVE_KEY)
  expect(localSaveRaw).not.toBeNull()

  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: /联机对战/ }).click()
  await expect(page.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await page.getByPlaceholder('输入昵称').fill('联机测试')
  await page.getByRole('button', { name: '创建房间' }).click()
  await expect(page.locator('.room-code b')).toBeVisible()
  // 模拟进入联机后浏览器仍残留本地自动存档的情况
  await page.evaluate(
    ({ key, value }) => localStorage.setItem(key, value),
    { key: AUTOSAVE_KEY, value: localSaveRaw ?? '' },
  )
  await page.reload()
  await page.waitForTimeout(300)
  await expect(page.getByRole('heading', { name: '继续上局' })).toHaveCount(0)
  await expect(page.locator('.pause-chip')).toHaveCount(0)
})