import { expect, test, type Page } from '@playwright/test'

async function expectAiPoolOnlineLayout(page: Page) {
  await expect(page.locator('.board .piece[data-node^="h"]')).toHaveCount(25)
  const pieces = await page.locator('.board .piece[data-node^="h"]').evaluateAll((elements) =>
    Object.fromEntries(
      elements.map((element) => [
        element.getAttribute('data-node') ?? '',
        (element.getAttribute('title') ?? '').split('（')[0],
      ]),
    ),
  )
  const prefix = Object.keys(pieces)[0].slice(0, 2)
  const mines = Object.entries(pieces)
    .filter(([, type]) => type === '地雷')
    .map(([node]) => node)
  expect(mines).toHaveLength(3)
  expect(mines.every((node) => node.startsWith(`${prefix}-1-`))).toBe(true)
  const hqTypes = [`${prefix}-0-1`, `${prefix}-0-3`].map((node) => pieces[node])
  expect(hqTypes.filter((type) => type === '军旗')).toHaveLength(1)
  expect(hqTypes.filter((type) => type === '排长')).toHaveLength(1)
}

test('本地热座完成四家调度并进入对局', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')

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
  await expect(page.getByRole('button', { name: '跳过' })).toBeVisible()
})

test('单机 AI 模式可完成布阵并自动行棋', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: /单机对战/ }).click()
  await page.getByRole('button', { name: '关闭' }).click()

  await expect(page.locator('.setup-tag')).toContainText('单机布阵')
  await page.getByRole('button', { name: '完成调度' }).click()
  await expect(page.locator('.mode-chip', { hasText: '单机对战' })).toBeVisible()

  const skip = page.getByRole('button', { name: '跳过' })
  await expect(skip).toBeVisible()
  await skip.click()
  await expect(skip).toBeHidden()
  // 三名电脑依次行棋后回到玩家回合
  await expect(skip).toBeVisible({ timeout: 20_000 })
})

test('联机模式支持创建/加入房间、聊天与双方提交布阵', async ({ browser }) => {
  const contextA = await browser.newContext()
  const contextB = await browser.newContext()
  const pageA = await contextA.newPage()
  const pageB = await contextB.newPage()

  await pageA.goto('/')
  await pageA.getByRole('button', { name: '设置' }).click()
  await pageA.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageA.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageA.getByPlaceholder('输入昵称').fill('测试甲')
  await pageA.getByRole('button', { name: '创建房间' }).click()
  await expect(pageA.locator('.room-code b')).toBeVisible()
  const roomCode = (await pageA.locator('.room-code b').innerText()).trim()
  expect(roomCode).toHaveLength(4)

  await pageB.goto('/')
  await pageB.getByRole('button', { name: '设置' }).click()
  await pageB.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageB.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await expect(pageB.locator('.room-row', { hasText: roomCode })).toBeVisible()
  await pageB.getByPlaceholder('输入昵称').fill('测试乙')
  await pageB.getByPlaceholder('输入 4 位房间码').fill(roomCode)
  await pageB.getByRole('button', { name: '加入房间' }).click()
  await expect(pageB.locator('.room-code b')).toHaveText(roomCode)

  await pageA.locator('.modal-close').click()
  await pageB.locator('.modal-close').click()
  await expectAiPoolOnlineLayout(pageA)
  await expectAiPoolOnlineLayout(pageB)

  const chatInput = pageA.getByPlaceholder('输入聊天内容，回车发送')
  await chatInput.fill('联机端到端测试消息')
  await chatInput.press('Enter')
  await expect(pageB.locator('.chat-list')).toContainText('联机端到端测试消息')

  await pageA.getByRole('button', { name: '完成调度' }).click()
  await expect(pageA.getByRole('button', { name: '取消调度' })).toBeVisible()
  await pageB.getByRole('button', { name: '完成调度' }).click()
  await expect(pageB.getByRole('button', { name: '取消调度' })).toBeVisible()

  await contextA.close()
  await contextB.close()
})
