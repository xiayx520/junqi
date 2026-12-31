import { expect, test } from '@playwright/test'

test('联机旁观求和只读、逃跑后结算保留完整名单，终局快照不重复播放胜负音', async ({
  browser,
}) => {
  const contextA = await browser.newContext()
  const contextB = await browser.newContext()
  const contextS = await browser.newContext()
  await contextA.addInitScript(() => {
    const store = globalThis as unknown as { __audioStarts?: number }
    store.__audioStarts = 0
    const proto = window.AudioScheduledSourceNode?.prototype
    if (proto) {
      const original = proto.start
      proto.start = function patchedStart(this: AudioScheduledSourceNode, ...args: unknown[]) {
        store.__audioStarts = (store.__audioStarts ?? 0) + 1
        return (original as (...input: unknown[]) => void).apply(this, args)
      }
    }
  })
  await contextB.addInitScript(() => {
    localStorage.setItem('junqi.settings.v2', JSON.stringify({ mode: 'ai' }))
  })
  const pageA = await contextA.newPage()
  const pageB = await contextB.newPage()
  const pageS = await contextS.newPage()

  await pageA.goto('/')
  await pageA.getByRole('button', { name: '设置' }).click()
  await pageA.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageA.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageA.getByPlaceholder('输入昵称').fill('甲')
  await pageA.getByRole('button', { name: '创建房间' }).click()
  await expect(pageA.locator('.room-code b')).toBeVisible()
  const roomCode = (await pageA.locator('.room-code b').innerText()).trim()

  await pageB.goto('/')
  await pageB.getByRole('button', { name: '设置' }).click()
  await pageB.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageB.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageB.getByPlaceholder('输入昵称').fill('乙')
  await pageB.getByPlaceholder('输入 4 位房间码').fill(roomCode)
  await pageB.getByRole('button', { name: '加入房间' }).click()
  await expect(pageB.locator('.room-code b')).toHaveText(roomCode)

  await pageS.goto('/')
  await pageS.getByRole('button', { name: '设置' }).click()
  await pageS.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageS.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageS.getByPlaceholder('输入昵称').fill('旁观者')
  const roomRow = pageS.locator('.room-row', { hasText: roomCode })
  await expect(roomRow).toBeVisible()
  await roomRow.getByRole('button', { name: '旁观' }).click()
  await expect(pageS.locator('.room-code b')).toHaveText(roomCode)

  await pageA.locator('.modal-close').click()
  await pageB.locator('.modal-close').click()
  await pageS.locator('.modal-close').click()

  // 乙移到 2 号位，与 0 号位甲组成对位双人局
  await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().onlineSwap(2)
  })
  await expect
    .poll(() =>
      pageB.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        return mod.useJunqi.getState().mySeat
      }),
    )
    .toBe(2)
  await pageA.getByRole('button', { name: '完成调度' }).click()
  await pageB.getByRole('button', { name: '完成调度' }).click()
  await expect(pageA.locator('.mode-chip', { hasText: '联机双人' })).toBeVisible()

  // 甲发起求和：乙有投票按钮，旁观者只看到只读提示
  await pageA.getByRole('button', { name: '求和', exact: true }).click()
  await expect(pageB.locator('.modal')).toBeVisible()
  await expect(pageB.getByRole('button', { name: '同意' })).toBeVisible()
  await expect(pageB.getByRole('button', { name: '拒绝' })).toBeVisible()
  await expect(pageS.locator('.modal')).toBeVisible()
  await expect(pageS.locator('.modal')).toContainText('你正在旁观，等待在场玩家确认求和')
  await expect(pageS.getByRole('button', { name: '同意' })).toHaveCount(0)
  await expect(pageS.getByRole('button', { name: '拒绝' })).toHaveCount(0)

  // 旁观者与发起者关闭求和弹窗后，后续快照（聊天）不应强制把求和弹窗重新弹出来
  await pageS.locator('.modal-close').click()
  await expect(pageS.locator('.modal')).toBeHidden()
  await pageA.locator('.modal-close').click()
  await expect(pageA.locator('.modal')).toBeHidden()
  await pageA.getByPlaceholder('输入聊天内容，回车发送').fill('求和期间的聊天')
  await pageA.getByPlaceholder('输入聊天内容，回车发送').press('Enter')
  await expect(pageS.locator('.chat-list')).toContainText('求和期间的聊天')
  await expect(pageS.locator('.modal')).toBeHidden()
  await expect(pageA.locator('.modal')).toBeHidden()

  // 乙拒绝求和，恢复到对局
  await pageB.getByRole('button', { name: '拒绝' }).click()
  await expect(pageA.locator('.modal')).toBeHidden()
  await expect(pageB.locator('.modal')).toBeHidden()

  // 乙逃跑结束对局：甲的结算表应保留逃跑方姓名和 -1 分
  await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().onlineLeave()
  })
  const resultModal = pageA.locator('.modal')
  await expect(resultModal).toBeVisible()
  const resultRows = resultModal.locator('.result-table .result-row:not(.head)')
  await expect(resultRows).toHaveCount(2)
  await expect(resultRows.filter({ hasText: '乙' })).toContainText('-1')
  await expect(resultRows.filter({ hasText: '甲' })).toContainText('胜方')

  // 终局后聊天触发快照广播，不应重复播放胜负音
  await pageA.waitForTimeout(700)
  const soundsBefore = await pageA.evaluate(
    () => (globalThis as unknown as { __audioStarts?: number }).__audioStarts ?? -1,
  )
  expect(soundsBefore).toBeGreaterThan(0)
  const instanceBefore = await pageA.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    return mod.useJunqi.getState().gameInstanceId
  })
  await pageA.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().sendChat('gg1')
    mod.useJunqi.getState().sendChat('gg2')
  })
  await pageA.waitForTimeout(600)
  const after = await pageA.evaluate(
    () => (globalThis as unknown as { __audioStarts?: number }).__audioStarts ?? -1,
  )
  expect(after).toBe(soundsBefore)
  const instanceAfter = await pageA.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    return mod.useJunqi.getState().gameInstanceId
  })
  expect(instanceAfter).toBe(instanceBefore)

  // 乙进入联机前是单机模式，退出后应恢复单机模式与电脑座位已确认状态
  const returned = await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const current = mod.useJunqi.getState()
    return { mode: current.settings.mode, confirmed: current.confirmed }
  })
  expect(returned.mode).toBe('ai')
  expect(returned.confirmed).toEqual({ 0: false, 1: true, 2: true, 3: true })

  await contextA.close()
  await contextB.close()
  await contextS.close()
})
