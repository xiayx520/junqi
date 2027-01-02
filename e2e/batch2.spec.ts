import { expect, test, type Page } from '@playwright/test'

const LAYOUTS_KEY = 'junqi.layouts.v1'

const ownTestIds = (type: string) =>
  `.board .piece[data-node^="h0-"][title^="${type}"]`

async function ownNodeOfType(page: Page, type: string): Promise<string> {
  const node = await page.locator(ownTestIds(type)).first().getAttribute('data-node')
  if (!node) throw new Error(`未找到我方棋子：${type}`)
  return node
}

// 随机布阵可能把同棋种放在固定两格，交换前后阵型一致就不会产生撤销记录；这里按当前座位挑选两个不同棋种。
// 只挑最后两排且避开大本营的格子（0-1 / 0-3），任意两枚棋子互换都不会触发军旗 / 地雷 / 炸弹的布阵硬校验。
const SAFE_SWAP_NODES = [
  '0-0',
  '0-2',
  '0-4',
  '1-0',
  '1-1',
  '1-2',
  '1-3',
  '1-4',
]

async function distinctOwnNodes(page: Page, seat: number): Promise<[string, string]> {
  const safeNodes = new Set(SAFE_SWAP_NODES.map((suffix) => `h${seat}-${suffix}`))
  const pieces = await page
    .locator(`.board .piece.face-up[data-node^="h${seat}-"]`)
    .evaluateAll((elements) =>
      elements.map((element) => ({
        node: element.getAttribute('data-node') ?? '',
        type: (element.getAttribute('title') ?? '').split('（')[0],
      })),
    )
  const candidates = pieces.filter((piece) => safeNodes.has(piece.node))
  const first = candidates[0]
  const second = first ? candidates.find((piece) => piece.type !== first.type) : undefined
  if (!first || !second) throw new Error(`座位 ${seat} 未找到两种不同棋种的可安全互换棋子`)
  return [first.node, second.node]
}

async function layoutSnapshot(page: Page): Promise<Record<string, string>> {
  return page.locator('.board .piece[data-node^="h0-"]').evaluateAll((elements) =>
    Object.fromEntries(
      elements.map((element) => [
        element.getAttribute('data-node') ?? '',
        (element.getAttribute('title') ?? '').split('（')[0],
      ]),
    ),
  )
}

async function centerOf(page: Page, nodeId: string) {
  const box = await page.locator(`.node-hit[data-node="${nodeId}"]`).boundingBox()
  if (!box) throw new Error(`节点不可见：${nodeId}`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function focusRiskNode(page: Page, target: string) {
  const button = page.locator('.setup-risk-btn')
  await expect(button).toBeVisible()
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await button.click()
    const focused = await page.locator('.piece.setup-focus').getAttribute('data-node')
    if (focused === target) return
  }
  throw new Error(`风险定位未聚焦到目标节点：${target}`)
}

test('布阵支持撤销 / 重做 / 恢复初始、错误定位与风险提示', async ({ page }) => {
  await page.goto('/')
  const initial = await layoutSnapshot(page)
  const flagNode = await ownNodeOfType(page, '军旗')
  const target = 'h0-5-2'
  expect(flagNode).not.toBe(target)

  // 点击交换后撤销 / 重做
  await page.locator(`.node-hit[data-node="${flagNode}"]`).click()
  await page.locator(`.node-hit[data-node="${target}"]`).click()
  await expect(page.locator(ownTestIds('军旗'))).toHaveAttribute('data-node', target)
  await expect(page.locator('.setup-valid')).toContainText('需调整')
  await expect(page.locator('.piece.invalid.setup-focus')).toHaveAttribute('data-node', target)

  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator(ownTestIds('军旗'))).toHaveAttribute('data-node', flagNode)
  await expect(page.locator('.setup-valid')).toContainText('阵型合规')
  await page.getByRole('button', { name: '重做', exact: true }).click()
  await expect(page.locator(ownTestIds('军旗'))).toHaveAttribute('data-node', target)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator(ownTestIds('军旗'))).toHaveAttribute('data-node', flagNode)
  await expect(page.getByRole('button', { name: '恢复进入布阵时的阵型' })).toBeDisabled()

  // 司令顶在最前排只提示风险、不阻止完成调度；点击可定位对应棋子
  const commanderNode = await ownNodeOfType(page, '司令')
  if (commanderNode !== 'h0-5-2') {
    await page.locator(`.node-hit[data-node="${commanderNode}"]`).click()
    await page.locator('.node-hit[data-node="h0-5-2"]').click()
  }
  await focusRiskNode(page, 'h0-5-2')
  await expect(page.locator('.toast')).toContainText('司令或军长位于最前排')

  // 地雷、炸弹放入前排产生多类校验错误，聚焦并支持“下一处问题”
  const mineNode = await ownNodeOfType(page, '地雷')
  const mineTarget = 'h0-5-0'
  await page.locator(`.node-hit[data-node="${mineNode}"]`).click()
  await page.locator(`.node-hit[data-node="${mineTarget}"]`).click()
  await expect(page.locator('.setup-issue.is-error')).toContainText('地雷只能放在最后两排')
  await expect(page.locator('.piece.invalid.setup-focus')).toHaveAttribute('data-node', mineTarget)

  const bombNode = await ownNodeOfType(page, '炸弹')
  const bombTarget = 'h0-5-4'
  await page.locator(`.node-hit[data-node="${bombNode}"]`).click()
  await page.locator(`.node-hit[data-node="${bombTarget}"]`).click()
  await expect(page.locator('.setup-issue-btn')).toBeVisible()
  await page.locator('.setup-issue-btn').click()
  await expect(page.locator('.setup-issue.is-error')).toContainText('炸弹不能放在第一排')
  await expect(page.locator('.piece.invalid.setup-focus')).toHaveAttribute('data-node', bombTarget)

  // 点击红色错误棋子也会显示对应原因
  await page.locator(`.node-hit[data-node="${mineTarget}"]`).click()
  await expect(page.locator('.setup-issue.is-error')).toContainText('地雷只能放在最后两排')
  await page.locator(`.node-hit[data-node="${mineTarget}"]`).click()

  // 校验失败阻止调度并自动聚焦问题棋子
  await page.getByRole('button', { name: '完成调度' }).click()
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')
  await expect(page.locator('.piece.invalid.setup-focus')).toHaveAttribute('data-node', mineTarget)
  await expect(page.locator('.toast')).toContainText('地雷只能放在最后两排')

  // 恢复进入布阵时的阵型
  await page.getByRole('button', { name: '恢复进入布阵时的阵型' }).click()
  await expect(page.locator('.setup-valid')).toContainText('阵型合规')
  await expect(page.locator('.piece.invalid')).toHaveCount(0)
  expect(await layoutSnapshot(page)).toEqual(initial)
  await expect(page.getByRole('button', { name: '恢复进入布阵时的阵型' })).toBeDisabled()
})

test('布阵支持拖拽交换、落点高亮，拖到非法位置不误触点击交换', async ({ page }) => {
  await page.goto('/')
  const flagNode = await ownNodeOfType(page, '军旗')
  const target = 'h0-5-2'
  expect(flagNode).not.toBe(target)

  const start = await centerOf(page, flagNode)
  const end = await centerOf(page, target)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + 12, start.y, { steps: 2 })
  await page.mouse.move(end.x, end.y, { steps: 10 })
  await expect(page.locator('.setup-drag-ghost')).toBeVisible()
  await expect(page.locator('.setup-drop-target')).toBeVisible()
  await page.mouse.up()
  await expect(page.locator('.setup-drag-ghost')).toHaveCount(0)
  await expect(page.locator(ownTestIds('军旗'))).toHaveAttribute('data-node', target)
  await expect(page.locator('.setup-drag-ghost')).toHaveCount(0)

  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator(ownTestIds('军旗'))).toHaveAttribute('data-node', flagNode)

  // 拖到行营空位（非法目标）取消交换，且不触发点击选中
  const camp = await centerOf(page, 'h0-2-1')
  const flagCenter = await centerOf(page, flagNode)
  await page.mouse.move(flagCenter.x, flagCenter.y)
  await page.mouse.down()
  await page.mouse.move(flagCenter.x + 12, flagCenter.y, { steps: 2 })
  await page.mouse.move(camp.x, camp.y, { steps: 10 })
  await expect(page.locator('.setup-drag-ghost')).toBeVisible()
  await expect(page.locator('.setup-drop-target')).toHaveCount(0)
  await page.mouse.up()
  await expect(page.locator(ownTestIds('军旗'))).toHaveAttribute('data-node', flagNode)
  await expect(page.locator('.piece.selected')).toHaveCount(0)
})

test('布局库缩略预览、重命名、覆盖保存二次确认、应用排序与刷新持久化', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '布局管理' }).click()
  await expect(page.getByRole('heading', { name: '布局管理' })).toBeVisible()

  const nameInput = page.getByPlaceholder('给当前阵型起个名字')
  await nameInput.fill('冲阵A')
  await page.getByRole('button', { name: '保存当前布阵' }).click()
  await nameInput.fill('守阵B')
  await page.getByRole('button', { name: '保存当前布阵' }).click()
  await expect(page.locator('.layout-row')).toHaveCount(2)
  await expect(page.locator('.layout-row').first()).toContainText('守阵B')
  await expect(page.locator('.layout-row').first().locator('.layout-thumb')).toBeVisible()
  await expect(page.locator('.layout-row').first().locator('.layout-thumb-cell.filled')).toHaveCount(25)

  const firstRow = page.locator('.layout-row').first()
  await firstRow.getByRole('button', { name: '重命名' }).click()
  await page.getByLabel('布局名称').fill('主力阵')
  await firstRow.getByRole('button', { name: '保存', exact: true }).click()
  await expect(firstRow).toContainText('主力阵')
  const beforeEdit = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), LAYOUTS_KEY)
  const original = beforeEdit.find((item: { name: string }) => item.name === '主力阵')
  expect(original.lastUsedAt).toBe(0)
  expect(original.updatedAt).toBe(original.createdAt)

  await page.locator('.modal-close').click()
  await page.locator('.node-hit[data-node="h0-0-0"]').click()
  await page.locator('.node-hit[data-node="h0-1-0"]').click()
  await page.getByRole('button', { name: '布局管理' }).click()
  const row = page.locator('.layout-row', { hasText: '主力阵' })
  await row.getByRole('button', { name: '覆盖保存' }).click()
  await expect(row.locator('.layout-confirm-text')).toContainText('用当前阵型覆盖')
  await row.getByRole('button', { name: '取消' }).click()
  const afterCancel = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), LAYOUTS_KEY)
  expect(afterCancel.find((item: { name: string }) => item.name === '主力阵').updatedAt).toBe(original.updatedAt)

  await row.getByRole('button', { name: '覆盖保存' }).click()
  // 确认覆盖带 400ms 防双击冷却，等待冷却结束后再确认
  await page.waitForTimeout(450)
  await row.getByRole('button', { name: '确认覆盖' }).click()
  const afterOverwrite = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), LAYOUTS_KEY)
  const overwritten = afterOverwrite.find((item: { name: string }) => item.name === '主力阵')
  expect(overwritten.id).toBe(original.id)
  expect(overwritten.createdAt).toBe(original.createdAt)
  expect(overwritten.lastUsedAt).toBe(original.lastUsedAt)
  expect(overwritten.updatedAt).toBeGreaterThan(original.createdAt)
  expect(overwritten.cells['0-0']).toBe(original.cells['1-0'])
  expect(overwritten.cells['1-0']).toBe(original.cells['0-0'])
  await expect(page.locator('.layout-row')).toHaveCount(2)
  await expect(page.locator('.layout-row').first()).toContainText('主力阵')

  // 应用“冲阵A”后更新最近使用时间并排到最前
  await page.locator('.layout-row', { hasText: '冲阵A' }).getByRole('button', { name: '应用' }).click()
  await expect(page.getByRole('heading', { name: '布局管理' })).toHaveCount(0)
  await page.getByRole('button', { name: '布局管理' }).click()
  const topRow = page.locator('.layout-row').first()
  await expect(topRow).toContainText('冲阵A')
  await expect(topRow.locator('.layout-last-used')).toContainText('最近使用')
  await expect(topRow.locator('.layout-last-used')).not.toContainText('尚未使用')
  const sorted = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), LAYOUTS_KEY)
  expect(sorted[0].name).toBe('冲阵A')
  expect(sorted[0].lastUsedAt).toBeGreaterThan(0)

  await page.reload()
  await page.getByRole('button', { name: '布局管理' }).click()
  await expect(page.locator('.layout-row')).toHaveCount(2)
  await expect(page.locator('.layout-row').first()).toContainText('冲阵A')
  await expect(page.locator('.layout-row', { hasText: '主力阵' })).toBeVisible()
  await expect(page.locator('.layout-row', { hasText: '主力阵' }).locator('.layout-thumb')).toBeVisible()
})

test('座位切换与取消调度后重置对应布阵历史，取消调度恢复到该家初始阵型', async ({ page }) => {
  await page.goto('/')
  const [first0, second0] = await distinctOwnNodes(page, 0)
  await page.locator(`.node-hit[data-node="${first0}"]`).click()
  await page.locator(`.node-hit[data-node="${second0}"]`).click()
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '完成调度' }).click()
  await expect(page.locator('.handoff')).toBeVisible()
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '我已准备好' }).click()

  // 下一家进入布阵时历史为空
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '重做', exact: true })).toBeDisabled()
  const [first1, second1] = await distinctOwnNodes(page, 1)
  await page.locator(`.node-hit[data-node="${first1}"]`).click()
  await page.locator(`.node-hit[data-node="${second1}"]`).click()
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '完成调度' }).click()
  await page.getByRole('button', { name: '我已准备好' }).click()
  await page.getByRole('button', { name: '完成调度' }).click()
  // 第三家完成调度后在交接界面取消：回到第三家重新布阵，历史清空，当前阵型作为新的初始基线
  await expect(page.locator('.handoff')).toBeVisible()
  await page.locator('.handoff-cancel').click()
  await expect(page.locator('.handoff')).toHaveCount(0)
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '重做', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '恢复进入布阵时的阵型' })).toBeDisabled()
})

test('本地玩家初始阵型来自规则化 AI 阵型池', async ({ page }) => {
  await page.goto('/')
  const pieces = await page.locator('.board .piece[data-node^="h0-"]').evaluateAll((elements) =>
    Object.fromEntries(
      elements.map((element) => [
        element.getAttribute('data-node') ?? '',
        (element.getAttribute('title') ?? '').split('（')[0],
      ]),
    ),
  )
  expect(Object.keys(pieces)).toHaveLength(25)
  const mines = Object.entries(pieces)
    .filter(([, type]) => type === '地雷')
    .map(([node]) => node)
  expect(mines).toHaveLength(3)
  expect(mines.every((node) => node.startsWith('h0-1-'))).toBe(true)
  const hqTypes = ['h0-0-1', 'h0-0-3'].map((node) => pieces[node])
  expect(hqTypes.filter((type) => type === '军旗')).toHaveLength(1)
  expect(hqTypes.filter((type) => type === '排长')).toHaveLength(1)
})