import { expect, test } from '@playwright/test'
import { readFileSync, statSync } from 'node:fs'

async function startHotseatGame(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().setSettings({ mode: 'hotseat', visibility: 'open' })
    mod.useJunqi.getState().randomizeAllAndStart()
  })
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        return mod.useJunqi.getState().stage
      }),
    )
    .toBe('play')
}

test('跨标签页本地设置与昵称写入不会破坏联机标签页的模式、昵称与自动存档', async ({
  browser,
}) => {
  const context = await browser.newContext()
  const pageB = await context.newPage()
  await pageB.goto('/')
  const pageA = await context.newPage()
  await pageA.goto('/')
  await pageA.getByRole('button', { name: '设置' }).click()
  await pageA.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageA.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageA.getByPlaceholder('输入昵称').fill('联机甲')
  await pageA.getByRole('button', { name: '创建房间' }).click()
  await expect(pageA.locator('.room-code b')).toBeVisible()
  const roomCode = (await pageA.locator('.room-code b').innerText()).trim()
  await pageA.locator('.modal-close').click()

  await pageB.waitForTimeout(300)
  const bBefore = await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    return { mode: state.settings.mode, roomId: state.roomId }
  })
  expect(bBefore.mode).toBe('hotseat')
  expect(bBefore.roomId).toBeNull()

  await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    state.setSettings({ sound: false })
    state.updateName(0, '本地改名乙')
  })
  await pageA.waitForTimeout(400)
  const aAfter = await pageA.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    return {
      mode: state.settings.mode,
      roomId: state.roomId,
      roomStatus: state.roomStatus,
      name0: state.profiles[0]?.name,
      autosave: localStorage.getItem('junqi.autosave.v1'),
    }
  })
  expect(aAfter.mode).toBe('online')
  expect(aAfter.roomId).toBe(roomCode)
  expect(aAfter.name0).toBe('联机甲')
  expect(aAfter.autosave).toBeNull()
  await context.close()
})

test('跨标签页设置同步不会直接改写进行中本地对局的明暗度或生成错误交接', async ({
  browser,
}) => {
  const context = await browser.newContext()
  const pageA = await context.newPage()
  const pageB = await context.newPage()
  await pageA.goto('/')
  await pageB.goto('/')
  await pageA.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().setSettings({ mode: 'hotseat', visibility: 'open' })
    mod.useJunqi.getState().randomizeAllAndStart()
  })
  await expect
    .poll(() =>
      pageA.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        return mod.useJunqi.getState().stage
      }),
    )
    .toBe('play')
  await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().setSettings({ visibility: 'dark' })
  })
  await pageA.waitForTimeout(350)
  const a = await pageA.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    return {
      visibility: state.settings.visibility,
      handoff: state.handoff,
      paused: state.paused,
      stage: state.stage,
      turn: state.game?.turn,
    }
  })
  expect(a.visibility).toBe('open')
  expect(a.handoff).toBeNull()
  expect(a.paused).toBe(false)
  expect(a.stage).toBe('play')
  await context.close()
})

test('存储写失败时设置回滚，结算战绩/进度/自动归档不假成功并提示失败', async ({ page }) => {
  await startHotseatGame(page)
  const beforeSettings = await page.evaluate(() => ({
    raw: localStorage.getItem('junqi.settings.v2'),
    autoRotate: JSON.parse(localStorage.getItem('junqi.settings.v2') ?? '{}').autoRotate,
  }))
  const settingsResult = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const original = Storage.prototype.setItem
    ;(window as unknown as { __origSetItem: typeof original }).__origSetItem = original
    Storage.prototype.setItem = function blocked() {
      throw new DOMException('quota', 'QuotaExceededError')
    }
    const before = mod.useJunqi.getState().settings.autoRotate
    mod.useJunqi.getState().setSettings({ autoRotate: !before })
    const state = mod.useJunqi.getState()
    return {
      toast: state.toast,
      before,
      after: state.settings.autoRotate,
      raw: localStorage.getItem('junqi.settings.v2'),
    }
  })
  expect(settingsResult.toast).toContain('设置未保存')
  expect(settingsResult.after).toBe(settingsResult.before)
  expect(settingsResult.raw).toBe(beforeSettings.raw)

  const finishBefore = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    return {
      profiles: localStorage.getItem('junqi.profiles.v1'),
      progress: localStorage.getItem('junqi.progress.v1'),
      games: state.profiles[0]?.games ?? 0,
      progressGames: state.progress.counters.games,
    }
  })
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    const game = structuredClone(state.game)
    if (!game) throw new Error('当前没有可用的对局')
    game.moveCount = 25
    game.turn = 0
    game.winner = null
    game.eliminated = { 0: false, 1: false, 2: true, 3: false }
    mod.useJunqi.setState({ game, handoff: null })
    mod.useJunqi.getState().surrender()
  })
  await page.waitForTimeout(150)
  const finishAfter = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    const original = (window as unknown as { __origSetItem?: () => void }).__origSetItem
    if (original) Storage.prototype.setItem = original
    return {
      toast: state.toast,
      profiles: localStorage.getItem('junqi.profiles.v1'),
      progress: localStorage.getItem('junqi.progress.v1'),
      games: state.profiles[0]?.games ?? 0,
      progressGames: state.progress.counters.games,
      archiveLen: state.replayArchive.length,
      currentReplayId: state.currentReplayId,
      storedArchive: localStorage.getItem('junqi.replays.v1'),
    }
  })
  expect(finishAfter.toast).toContain('战绩未保存')
  expect(finishAfter.toast).toContain('收藏进度未保存')
  expect(finishAfter.toast).toContain('未能收录本局复盘')
  expect(finishAfter.profiles).toBe(finishBefore.profiles)
  expect(finishAfter.progress).toBe(finishBefore.progress)
  expect(finishAfter.games).toBe(finishBefore.games)
  expect(finishAfter.progressGames).toBe(finishBefore.progressGames)
  expect(finishAfter.archiveLen).toBe(0)
  expect(finishAfter.currentReplayId).toBeNull()
  expect(finishAfter.storedArchive).toBeNull()
})

test('结算自动归档会执行 4.5MB 预算淘汰，不写出超预算归档', async ({ page }) => {
  await page.goto('/')
  const seed = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const archive = await import('/src/lib/replayArchive.ts')
    const engine = await import('/src/game/engine.ts')
    const state = mod.useJunqi.getState()
    const realGame = engine.createGame(state.layouts)
    const frameLen = JSON.stringify(realGame).length
    const framesPerEntry = Math.ceil(495_000 / frameLen)
    const entries = []
    for (let i = 0; i < 10; i += 1) {
      entries.push(
        archive.createArchivedReplay(
          {
            name: `旧局${i}`,
            createdAt: 1_000_000 + i * 1000,
            mode: 'hotseat',
            playerNames: ['甲', '乙', '丙', '丁'],
            moveCount: framesPerEntry - 1,
            winner: 0,
            favorite: i === 0 || i === 8,
            rulesVersion: 1,
            timeline: Array.from({ length: framesPerEntry }, () => structuredClone(realGame)),
            events: [],
            comments: {},
            perspective: 0,
          },
          [],
        ),
      )
    }
    const ok = archive.saveReplayArchive(entries)
    return { ok, totalLen: JSON.stringify(entries).length }
  })
  expect(seed.ok).toBe(true)
  expect(seed.totalLen).toBeGreaterThan(4.5 * 1024 * 1024)

  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().setSettings({ mode: 'hotseat', visibility: 'open' })
    mod.useJunqi.getState().randomizeAllAndStart()
  })
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        return mod.useJunqi.getState().stage
      }),
    )
    .toBe('play')
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    const game = structuredClone(state.game)
    if (!game) throw new Error('当前没有可用的对局')
    game.moveCount = 25
    game.turn = 0
    game.winner = null
    game.eliminated = { 0: false, 1: false, 2: true, 3: false }
    mod.useJunqi.setState({ game, handoff: null })
    mod.useJunqi.getState().surrender()
  })
  await page.waitForTimeout(250)
  const post = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    const stored = JSON.parse(localStorage.getItem('junqi.replays.v1') || '[]') as Array<{
      name: string
      favorite: boolean
    }>
    return {
      storedCount: stored.length,
      storedLen: JSON.stringify(stored).length,
      hasNewest: stored.some((entry) => !entry.name.startsWith('旧局')),
      favorites: stored.filter((entry) => entry.favorite).map((entry) => entry.name),
      names: stored.map((entry) => entry.name),
      memoryCount: state.replayArchive.length,
    }
  })
  expect(post.storedLen).toBeLessThanOrEqual(4.5 * 1024 * 1024)
  expect(post.storedCount).toBeLessThan(11)
  expect(post.hasNewest).toBe(true)
  expect(post.favorites).toContain('旧局0')
  expect(post.favorites).toContain('旧局8')
  expect(post.names).not.toContain('旧局1')
  expect(post.memoryCount).toBe(post.storedCount)
})

test.use({ acceptDownloads: true })
test('200 帧长复盘真实导出后可再次导入', async ({ page }) => {
  await startHotseatGame(page)
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    const frame = structuredClone(state.game)
    if (!frame) throw new Error('当前没有可用的对局')
    frame.winner = 0
    frame.moveCount = 199
    const timeline = Array.from({ length: 200 }, () => structuredClone(frame))
    mod.useJunqi.setState({
      stage: 'end',
      game: frame,
      timeline,
      replayEvents: [],
      comments: {},
      currentReplayId: null,
      importedReplayName: '长对局200帧',
      importedReplayFavorite: false,
      perspective: 0,
      modal: 'none',
    })
  })
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(async () => {
      const mod = await import('/src/store/gameStore.ts')
      mod.useJunqi.getState().exportReplay()
    }),
  ])
  const path = await download.path()
  expect(path).not.toBeNull()
  const exportedSize = path ? statSync(path).size : -1
  expect(exportedSize).toBeGreaterThan(2 * 1024 * 1024)
  expect(exportedSize).toBeLessThan(8 * 1024 * 1024)
  const exportedText = path ? readFileSync(path, 'utf8') : ''
  const imported = await page.evaluate(async (content) => {
    const mod = await import('/src/store/gameStore.ts')
    const file = new File([content], 'long-replay.json', { type: 'application/json' })
    await mod.useJunqi.getState().importFile(file, 'replay')
    const state = mod.useJunqi.getState()
    return { toast: state.toast, stage: state.stage, timelineLen: state.timeline.length }
  }, exportedText)
  expect(imported.toast).toBe('复盘调入成功')
  expect(imported.stage).toBe('end')
  expect(imported.timelineLen).toBe(200)
})

test('自动存档跨标签冲突时提供选择，不再静默恢复其他标签页对局（D-07）', async ({
  browser,
}) => {
  const context = await browser.newContext()
  const pageA = await context.newPage()
  const pageB = await context.newPage()
  await pageA.goto('/')
  await pageB.goto('/')

  const startLocalGame = (page: import('@playwright/test').Page) =>
    page.evaluate(async () => {
      const mod = await import('/src/store/gameStore.ts')
      const state = mod.useJunqi.getState()
      state.setSettings({ mode: 'hotseat', visibility: 'open' })
      state.randomizeAllAndStart()
      const latest = mod.useJunqi.getState()
      return {
        game: JSON.stringify(latest.game),
        instanceId: latest.gameInstanceId,
        tabId: sessionStorage.getItem('junqi.tab.id'),
      }
    })
  const makeMoveOnPage = (page: import('@playwright/test').Page, times = 1) =>
    page.evaluate(async (count) => {
      const mod = await import('/src/store/gameStore.ts')
      const moves = await import('/src/game/moves.ts')
      for (let index = 0; index < count; index += 1) {
        const state = mod.useJunqi.getState()
        if (!state.game || state.stage !== 'play') break
        const legal = moves.getAllLegalMoves(state.game, state.game.turn)
        if (!legal.length) break
        state.selectBoardNode(legal[0].from)
        mod.useJunqi.getState().performMove(legal[0].to)
      }
      await new Promise((resolve) => setTimeout(resolve, 120))
      return JSON.parse(localStorage.getItem('junqi.autosave.v1') ?? 'null')
    }, times)

  const aGame = await startLocalGame(pageA)
  await makeMoveOnPage(pageA, 1)
  const bGame = await startLocalGame(pageB)
  await makeMoveOnPage(pageB, 1)
  const bAfterMove = await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    return JSON.stringify(mod.useJunqi.getState().game)
  })
  expect(aGame.tabId).not.toBe(bGame.tabId)

  // A 继续行动覆盖公共存档；B 的 sessionStorage 仍保留自己的上局
  const sharedFromA1 = await makeMoveOnPage(pageA, 1)
  expect(sharedFromA1?.ownerTabId).toBe(aGame.tabId)
  await pageB.reload()
  await expect(pageB.getByRole('heading', { name: '检测到其他标签页的存档' })).toBeVisible()
  await expect(pageB.getByRole('button', { name: '继续本标签页上局' })).toBeVisible()
  // N-2：冲突弹窗被联机弹窗覆盖后，关闭联机弹窗应自动恢复冲突选择
  await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().openModal('online')
  })
  await expect(pageB.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().closeModal()
  })
  await expect(pageB.getByRole('heading', { name: '检测到其他标签页的存档' })).toBeVisible()
  await pageB.getByRole('button', { name: '继续本标签页上局' }).click()
  const afterOwn = await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    return { modal: state.modal, game: JSON.stringify(state.game) }
  })
  expect(afterOwn.modal).toBe('none')
  expect(afterOwn.game).toBe(bAfterMove)

  // 再次冲突时选择载入其他标签页存档
  const sharedFromA2 = await makeMoveOnPage(pageA, 1)
  expect(sharedFromA2?.ownerTabId).toBe(aGame.tabId)
  await pageB.reload()
  await expect(pageB.getByRole('heading', { name: '检测到其他标签页的存档' })).toBeVisible()
  await pageB.getByRole('button', { name: '载入其他标签页存档' }).click()
  const afterShared = await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    return { modal: state.modal, game: JSON.stringify(state.game) }
  })
  expect(afterShared.modal).toBe('none')
  expect(afterShared.game).toBe(JSON.stringify(sharedFromA2.game))

  // 第三次冲突时放弃本标签页上局：只清本页备用存档，不删其他标签页公共存档
  const sharedFromA3 = await makeMoveOnPage(pageA, 1)
  expect(sharedFromA3?.ownerTabId).toBe(aGame.tabId)
  await pageB.reload()
  await expect(pageB.getByRole('heading', { name: '检测到其他标签页的存档' })).toBeVisible()
  await pageB.getByRole('button', { name: '放弃本标签页上局并新开一局' }).click()
  const afterAbandon = await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    return {
      modal: state.modal,
      stage: state.stage,
      tabBackup: sessionStorage.getItem('junqi.autosave.tab'),
      shared: JSON.parse(localStorage.getItem('junqi.autosave.v1') ?? 'null'),
    }
  })
  expect(afterAbandon.modal).toBe('none')
  expect(afterAbandon.stage).toBe('setup')
  expect(afterAbandon.tabBackup).toBeNull()
  expect(afterAbandon.shared?.ownerTabId).toBe(aGame.tabId)
  expect(afterAbandon.shared?.game.moveCount).toBe(sharedFromA3?.game?.moveCount)

  // 直接关闭冲突状态后 resumeShared 被清空，后续打开并关闭普通弹窗不会粘滞复活冲突弹窗
  const stickyCheck = await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const shared = JSON.parse(localStorage.getItem('junqi.autosave.v1') ?? 'null')
    mod.useJunqi.setState({ resumeShared: shared, resumeCandidate: null, modal: 'resume' })
    mod.useJunqi.getState().closeModal()
    const afterClose = {
      modal: mod.useJunqi.getState().modal,
      resumeShared: mod.useJunqi.getState().resumeShared,
    }
    mod.useJunqi.getState().openModal('settings')
    mod.useJunqi.getState().closeModal()
    const afterCycle = {
      modal: mod.useJunqi.getState().modal,
      resumeShared: mod.useJunqi.getState().resumeShared,
    }
    return { afterClose, afterCycle }
  })
  expect(stickyCheck.afterClose).toEqual({ modal: 'none', resumeShared: null })
  expect(stickyCheck.afterCycle).toEqual({ modal: 'none', resumeShared: null })
  await context.close()
})

test('UI 遗留回归：棋盘方向键、系统减少动态即时切换、装饰 SVG 隐藏与 Toast 避让弹窗', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.setup-tag')).toBeVisible()

  // UI-7 装饰性 svg 必须 aria-hidden，或显式提供 aria-label / role=img / title
  const unlabeledSvgCount = await page.evaluate(
    () =>
      [...document.querySelectorAll('svg')].filter(
        (svg) =>
          svg.getAttribute('aria-hidden') !== 'true' &&
          !svg.getAttribute('aria-label') &&
          svg.getAttribute('role') !== 'img' &&
          !svg.querySelector('title'),
      ).length,
  )
  expect(unlabeledSvgCount).toBe(0)

  // UI-4 方向键在同一视觉行/列移动焦点
  const firstNode = page.locator('button.node-hit').first()
  await firstNode.focus()
  const beforeNode = await firstNode.getAttribute('data-node')
  await page.keyboard.press('ArrowRight')
  const afterNode = await page.evaluate(() => document.activeElement?.getAttribute('data-node'))
  expect(afterNode).toBeTruthy()
  expect(afterNode).not.toBe(beforeNode)
  await page.keyboard.press('ArrowLeft')
  const backNode = await page.evaluate(() => document.activeElement?.getAttribute('data-node'))
  expect(backNode).toBe(beforeNode)

  // UI-10 系统减少动态偏好运行时变化立即生效，关闭后恢复
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('html')).toHaveAttribute('data-animation', 'reduced')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(page.locator('html')).toHaveAttribute('data-animation', 'full')

  // UI-6 弹窗打开时 Toast 视觉隐藏（保留 aria-live 播报），关闭后立即恢复可见
  await page.getByRole('button', { name: '设置' }).click()
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().showToast('测试提示：新解锁内容')
  })
  await expect(page.locator('.toast')).toHaveClass(/toast-modal-hidden/)
  await expect(page.locator('.toast')).toHaveCSS('opacity', '0')
  // NEW-1：入场动画 200ms 窗口内也不允许瞬态透出 opacity > 0
  const hiddenOpacitySamples = await page.evaluate(async () => {
    const toast = document.querySelector('.toast')!
    const samples: string[] = []
    for (let index = 0; index < 4; index += 1) {
      samples.push(getComputedStyle(toast).opacity)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return samples
  })
  expect(hiddenOpacitySamples).toEqual(['0', '0', '0', '0'])
  await page.locator('.modal-close').click()
  await expect(page.locator('.toast')).not.toHaveClass(/toast-modal-hidden/)
  await expect(page.locator('.toast')).toBeVisible()

  // 先有 Toast 再打开弹窗同样隐藏；UI F-1 点击遮罩关闭后焦点回到触发按钮
  await page.getByRole('button', { name: '设置' }).click()
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().showToast('弹窗关闭后恢复')
  })
  await expect(page.locator('.toast')).toHaveClass(/toast-modal-hidden/)
  const backdropBox = await page.locator('.modal-backdrop').boundingBox()
  expect(backdropBox).not.toBeNull()
  await page.mouse.click(backdropBox!.x + 10, backdropBox!.y + 10)
  await expect(page.locator('.modal')).toHaveCount(0)
  await expect(page.locator('.toast')).not.toHaveClass(/toast-modal-hidden/)
  await expect(page.locator('.toast')).toBeVisible()
  const focusedAfterBackdrop = await page.evaluate(() => document.activeElement?.textContent?.trim())
  expect(focusedAfterBackdrop).toBe('设置')

  // 遮罩关闭设置弹窗时，正在编辑的昵称输入框先 blur 提交，不丢失修改
  await page.getByRole('button', { name: '设置' }).click()
  const nameInput = page.locator('.name-editor input').first()
  const originalName = await nameInput.inputValue()
  await nameInput.fill('遮罩提交昵称')
  const nicknameBackdrop = await page.locator('.modal-backdrop').boundingBox()
  expect(nicknameBackdrop).not.toBeNull()
  await page.mouse.click(nicknameBackdrop!.x + 10, nicknameBackdrop!.y + 10)
  await expect(page.locator('.modal')).toHaveCount(0)
  const savedName = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    return mod.useJunqi.getState().profiles[0]?.name
  })
  expect(savedName).toBe('遮罩提交昵称')
  await page.getByRole('button', { name: '设置' }).click()
  await expect(page.locator('.name-editor input').first()).toHaveValue('遮罩提交昵称')
  await page.locator('.modal-close').click()
  // 恢复原昵称，避免影响同页后续断言
  await page.evaluate(async (restoreName) => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().updateName(0, restoreName)
  }, originalName)
})

test('移动端遗留回归：超窄屏玩家卡 2×2，横屏矮屏交接幕布取消调度无需滚动可见', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  await expect(page.locator('.setup-tag')).toBeVisible()
  const columns = await page.locator('.scene.mobile .player-strip').evaluate((element) => {
    const value = getComputedStyle(element).gridTemplateColumns
    return value.trim().split(/\s+/).length
  })
  expect(columns).toBe(2)
  const overflowX = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(overflowX).toBeLessThanOrEqual(1)

  await page.setViewportSize({ width: 667, height: 375 })
  await page.reload()
  await expect(page.locator('.setup-tag')).toBeVisible()
  await page.getByRole('button', { name: '完成调度' }).click()
  await expect(page.locator('.handoff')).toBeVisible()
  const cancel = page.locator('.handoff-cancel')
  await expect(cancel).toBeVisible()
  const box = await cancel.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height).toBeLessThanOrEqual(375)
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(667)
  await cancel.click()
  await expect(page.locator('.handoff')).toHaveCount(0)

  // L-5：320×568 对局进行中顶栏「暂停」按钮完整落在视口内，不被右侧裁切
  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().setSettings({ mode: 'hotseat', visibility: 'open' })
    mod.useJunqi.getState().randomizeAllAndStart()
  })
  const pauseChip = page.locator('.pause-chip')
  await expect(pauseChip).toBeVisible()
  const pauseBox = await pauseChip.boundingBox()
  expect(pauseBox).not.toBeNull()
  expect(pauseBox!.x).toBeGreaterThanOrEqual(0)
  expect(pauseBox!.x + pauseBox!.width).toBeLessThanOrEqual(320)
  expect(pauseBox!.y + pauseBox!.height).toBeLessThanOrEqual(568)
})
