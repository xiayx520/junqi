import { expect, test } from '@playwright/test'

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
})

const readZoomState = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const raw = localStorage.getItem('junqi.mobileBoardZoom')
    return raw ? (JSON.parse(raw) as { scale: number; centerX: number; centerY: number }) : null
  })

test('移动端棋盘支持双指缩放、按钮同步和横竖屏 / 刷新恢复', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.locator('.scene.mobile')).toBeVisible()
  const zoomButton = page.getByRole('button', { name: '放大棋盘' })
  await expect(zoomButton).toBeVisible()
  const shell = page.locator('.board-shell')
  const initialWidth = (await shell.boundingBox())?.width ?? 0
  expect(initialWidth).toBeGreaterThan(0)

  // 通过 Chromium 触摸事件模拟双指放大
  const client = await context.newCDPSession(page)
  const viewportBox = await page.locator('.board-viewport').boundingBox()
  if (!viewportBox) throw new Error('未找到棋盘视口')
  const centerX = viewportBox.x + viewportBox.width / 2
  const centerY = viewportBox.y + viewportBox.height / 2
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: centerX - 40, y: centerY, id: 1 },
      { x: centerX + 40, y: centerY, id: 2 },
    ],
  })
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      { x: centerX - 70, y: centerY, id: 1 },
      { x: centerX + 70, y: centerY, id: 2 },
    ],
  })
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

  await expect.poll(async () => (await readZoomState(page))?.scale ?? 0).toBeGreaterThan(1.5)
  const zoomedWidth = (await shell.boundingBox())?.width ?? 0
  expect(zoomedWidth).toBeGreaterThan(initialWidth * 1.4)
  await expect(page.getByRole('button', { name: '还原棋盘' })).toBeVisible()

  // 刷新后恢复缩放倍数
  await page.reload()
  await expect(page.getByRole('button', { name: '还原棋盘' })).toBeVisible()
  await expect
    .poll(async () => (await shell.boundingBox())?.width ?? 0)
    .toBeGreaterThan(initialWidth * 1.4)
  await expect.poll(async () => (await readZoomState(page))?.scale ?? 0).toBeGreaterThan(1.5)

  // 滚动到右下方后旋转屏幕，视口中心应保持在大致位置
  await page.locator('.board-viewport').evaluate((element) => {
    element.scrollLeft = Math.max(0, element.scrollWidth - element.clientWidth) * 0.75
    element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight) * 0.6
    element.dispatchEvent(new Event('scroll'))
  })
  await expect.poll(async () => (await readZoomState(page))?.centerX ?? 0).toBeCloseTo(0.75, 1)
  await expect.poll(async () => (await readZoomState(page))?.centerY ?? 0).toBeCloseTo(0.6, 1)

  await page.setViewportSize({ width: 844, height: 390 })
  await expect(page.getByRole('button', { name: '还原棋盘' })).toBeVisible()
  await expect
    .poll(async () =>
      page.locator('.board-viewport').evaluate((element) => {
        const maxScrollX = element.scrollWidth - element.clientWidth
        return maxScrollX > 0 ? element.scrollLeft / maxScrollX : 0.5
      }),
    )
    .toBeCloseTo(0.75, 1)
  const rotatedState = await page.locator('.board-viewport').evaluate((element) => {
    const maxScrollX = element.scrollWidth - element.clientWidth
    const maxScrollY = element.scrollHeight - element.clientHeight
    return {
      centerX: maxScrollX > 0 ? element.scrollLeft / maxScrollX : 0.5,
      centerY: maxScrollY > 0 ? element.scrollTop / maxScrollY : 0.5,
    }
  })
  expect(rotatedState.centerX).toBeGreaterThan(0.65)
  expect(rotatedState.centerY).toBeGreaterThan(0.5)

  // 点击还原棋盘后同步恢复为 1x
  await page.getByRole('button', { name: '还原棋盘' }).click()
  await expect(page.getByRole('button', { name: '放大棋盘' })).toBeVisible()
  await expect.poll(async () => (await readZoomState(page))?.scale ?? 0).toBeCloseTo(1, 2)
})
