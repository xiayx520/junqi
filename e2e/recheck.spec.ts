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
  animationLevel: 'reduced',
  battleFxLevel: 'simple',
  lowPerformanceMode: false,
  battleResultCard: true,
  battleRuleHints: false,
  characterDialogue: false,
  theme: 'classic',
  pieceSkin: 'theme',
  materialTexture: false,
  avatarAnimate: false,
  showMovedMarker: false,
  uiScale: 1,
  pieceFontSize: 'medium',
  highContrast: false,
  volumes: { move: 1, battle: 1, countdown: 1 },
}

async function openWithSettings(page: Page, overrides: Record<string, unknown> = {}) {
  await page.addInitScript((settings) => {
    localStorage.setItem('junqi.settings.v2', JSON.stringify(settings))
  }, { ...BASE_SETTINGS, ...overrides })
  await page.goto('/')
}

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

test('本地对局打开联机大厅但不入房直接关闭后，本地对局、计时与自动存档保持正常', async ({
  page,
}) => {
  await openWithSettings(page)
  await completeHotseatSetup(page)
  await expect
    .poll(() => page.evaluate(() => Boolean(localStorage.getItem('junqi.autosave.v1'))))
    .toBe(true)

  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: /联机对战/ }).click()
  await expect(page.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await page.locator('.modal-close').click()
  await expect(page.locator('.modal')).toBeHidden()

  await expect(page.locator('.mode-chip', { hasText: '本地四人' })).toBeVisible()
  await expect(page.locator('.turn-clock')).toBeVisible()
  const state = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const current = mod.useJunqi.getState()
    const moves = await import('/src/game/moves.ts')
    const game = current.game
    const from =
      game === null
        ? null
        : [...new Set(Object.keys(game.board))].find(
            (nodeId) =>
              game.board[nodeId]?.owner === game.turn &&
              moves.getLegalMoves(game, nodeId).length > 0,
          ) ?? null
    return {
      mode: current.settings.mode,
      stage: current.stage,
      paused: current.paused,
      hasAutosave: Boolean(localStorage.getItem('junqi.autosave.v1')),
      from,
    }
  })
  expect(state.mode).toBe('hotseat')
  expect(state.stage).toBe('play')
  expect(state.paused).toBe(false)
  expect(state.hasAutosave).toBe(true)
  expect(state.from).not.toBeNull()

  // 棋盘仍可正常选中棋子并显示合法落点
  await page.locator(`button.node-hit[data-node="${state.from}"]`).click()
  await expect(page.locator('.move-marker').first()).toBeVisible()
})

test('暗棋热座战斗结果卡在交接幕布关闭后补显，炸弹炸军旗提示军旗被毁', async ({ page }) => {
  await openWithSettings(page, { visibility: 'dark' })
  await completeHotseatSetup(page)
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    if (!state.game) throw new Error('当前没有可用的对局棋盘')
    const game = structuredClone(state.game)
    game.board['h0-5-2'] = { id: 'last-move-attacker', type: 'bomb', owner: 0 }
    game.board['k2-1'] = { id: 'last-move-defender', type: 'flag', owner: 1 }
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
  await expect(page.locator('.move-marker').first()).toBeVisible()
  await page.locator('button.node-hit[data-node="k2-1"]').click()

  // 暗棋热座走子后先出现交接幕布，幕布关闭前不弹结果卡
  await expect(page.locator('.handoff')).toBeVisible()
  await expect(page.locator('.battle-result-card')).toHaveCount(0)
  await page.getByRole('button', { name: '我已准备好' }).click()
  const card = page.locator('.battle-result-card')
  await expect(card).toBeVisible()
  await expect(card).toContainText('军旗被炸毁')
})

test('同一局面实例重置后重复相同走子仍会重新闪烁最后一步红框', async ({ page }) => {
  await openWithSettings(page, { animationLevel: 'full' })
  await completeHotseatSetup(page)

  const prepare = async () => {
    await page.evaluate(async () => {
      const mod = await import('/src/store/gameStore.ts')
      const state = mod.useJunqi.getState()
      if (!state.game) throw new Error('当前没有可用的对局棋盘')
      const game = structuredClone(state.game)
      game.board['h0-5-2'] = { id: 'last-move-attacker', type: 'platoonCommander', owner: 0 }
      game.board['k2-1'] = { id: 'last-move-defender', type: 'regimentCommander', owner: 1 }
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
  }
  const makeMove = async () => {
    await page.locator('button.node-hit[data-node="h0-5-2"]').click()
    await expect(page.locator('.move-marker').first()).toBeVisible()
    await page.locator('button.node-hit[data-node="k2-1"]').click()
    await expect(page.locator('.piece.last-move-flash .piece-last-move-ring')).toHaveCount(1)
  }

  await prepare()
  await makeMove()
  // 保持同一 gameInstanceId / moveSeq，仅重置到走子前局面，再走完全相同的走子
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    const initial = structuredClone(state.timeline[0])
    mod.useJunqi.setState({
      stage: 'play',
      game: structuredClone(initial),
      timeline: [structuredClone(initial)],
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
      turnStartedAt: Date.now(),
    })
  })
  await makeMove()
})

test('热座暂停中切换明暗度会解除暂停并恢复正常计时', async ({ page }) => {
  await openWithSettings(page, { visibility: 'dark' })
  await completeHotseatSetup(page)
  await page.locator('.pause-chip').click()
  await expect(page.locator('.pause-chip')).toHaveText('继续对局')
  await expect(page.locator('.board-paused')).toBeVisible()

  await page.getByRole('button', { name: '设置' }).click()
  await page.locator('.option-card', { hasText: '全明' }).click()
  await page.locator('.modal-close').click()
  await expect(page.locator('.modal')).toBeHidden()

  const state = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const current = mod.useJunqi.getState()
    return {
      paused: current.paused,
      visibility: current.settings.visibility,
      handoff: current.handoff,
    }
  })
  expect(state.paused).toBe(false)
  expect(state.visibility).toBe('open')
  expect(state.handoff).toBeNull()
  await expect(page.locator('.board-paused')).toHaveCount(0)
  await expect(page.locator('.pause-chip')).toHaveText('暂停')
  await expect(page.locator('.turn-clock')).toBeVisible()
})

test('同令牌新标签页加入同一座位时，旧标签页立即收到座位被替换并退出房间', async ({
  browser,
}) => {
  const context = await browser.newContext()
  const pageA = await context.newPage()
  const pageB = await context.newPage()
  await pageB.goto('/')
  await pageA.goto('/')
  await pageA.getByRole('button', { name: '设置' }).click()
  await pageA.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageA.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageA.getByPlaceholder('输入昵称').fill('甲标签')
  await pageA.getByRole('button', { name: '创建房间' }).click()
  await expect(pageA.locator('.room-code b')).toBeVisible()
  const roomCode = (await pageA.locator('.room-code b').innerText()).trim()
  await pageA.locator('.modal-close').click()

  await pageB.getByRole('button', { name: '设置' }).click()
  await pageB.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageB.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageB.getByPlaceholder('输入昵称').fill('乙标签')
  await pageB.getByPlaceholder('输入 4 位房间码').fill(roomCode)
  await pageB.getByRole('button', { name: '加入房间' }).click()
  await expect(pageB.locator('.room-code b')).toHaveText(roomCode)

  await expect(pageA.locator('.toast')).toContainText('其他标签页')
  const oldTab = await pageA.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const current = mod.useJunqi.getState()
    return { roomId: current.roomId, mode: current.settings.mode }
  })
  expect(oldTab.roomId).toBeNull()
  expect(oldTab.mode).toBe('hotseat')
  const shared = await pageA.evaluate(() => ({
    mode: (JSON.parse(localStorage.getItem('junqi.settings.v2') ?? '{}') as { mode?: string }).mode,
    hasRoomRecord: Boolean(localStorage.getItem('junqi.online.room')),
  }))
  expect(shared.mode).toBe('online')
  expect(shared.hasRoomRecord).toBe(true)
  await pageB.locator('.modal-close').click()
  await pageB.reload()
  await expect
    .poll(() =>
      pageB.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        return mod.useJunqi.getState().roomId
      }),
    )
    .toBe(roomCode)
  const newTabAfterReload = await pageB.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const current = mod.useJunqi.getState()
    return { mode: current.settings.mode, mySeat: current.mySeat }
  })
  expect(newTabAfterReload.mode).toBe('online')
  expect(newTabAfterReload.mySeat).toBe(0)
  await context.close()
})

test('热座暂停中由全明切换四暗，交接幕布关闭后保留暂停时剩余时间', async ({ page }) => {
  await openWithSettings(page, { visibility: 'open' })
  await completeHotseatSetup(page)
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.setState({ turnStartedAt: Date.now() - 2800 })
  })
  await page.locator('.pause-chip').click()
  const pausedRemaining = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    const pausedAt = state.pausedAt ?? Date.now()
    return 30000 - (pausedAt - state.turnStartedAt)
  })

  await page.getByRole('button', { name: '设置' }).click()
  await page.locator('.option-card', { hasText: '四暗' }).click()
  // 同一设置会话内反复切换明暗度后最终停在四暗，仍应保留暂停时的剩余时间
  await page.locator('.option-card', { hasText: '全明' }).click()
  await page.locator('.option-card', { hasText: '四暗' }).click()
  await page.locator('.modal-close').click()

  await expect(page.locator('.handoff')).toBeVisible()
  await expect(page.locator('.board-paused')).toHaveCount(0)
  await page.getByRole('button', { name: '我已准备好' }).click()
  await expect(page.locator('.handoff')).toHaveCount(0)

  const after = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    return {
      paused: state.paused,
      handoff: state.handoff,
      remaining: 30000 - (Date.now() - state.turnStartedAt),
    }
  })
  expect(after.paused).toBe(false)
  expect(after.handoff).toBeNull()
  expect(after.remaining).toBeGreaterThan(pausedRemaining - 500)
  expect(after.remaining).toBeLessThan(pausedRemaining + 300)
})

test('联机对局中同令牌新标签页接管：旧标签延迟处理也不破坏共享存储、不播放失败音，刷新可恢复', async ({
  browser,
}) => {
  const contextA = await browser.newContext()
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
  const contextC = await browser.newContext()
  const pageA = await contextA.newPage()
  const pageC = await contextC.newPage()
  await pageA.goto('/')
  await pageA.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().setSettings({ sound: true })
  })
  await pageA.getByRole('button', { name: '设置' }).click()
  await pageA.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageA.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageA.getByPlaceholder('输入昵称').fill('甲标签')
  await pageA.getByRole('button', { name: '创建房间' }).click()
  await expect(pageA.locator('.room-code b')).toBeVisible()
  const roomCode = (await pageA.locator('.room-code b').innerText()).trim()
  await pageA.locator('.modal-close').click()

  await pageC.goto('/')
  await pageC.getByRole('button', { name: '设置' }).click()
  await pageC.getByRole('button', { name: /联机对战/ }).click()
  await expect(pageC.getByRole('heading', { name: '联机大厅' })).toBeVisible()
  await pageC.getByPlaceholder('输入昵称').fill('对手丙')
  await pageC.getByPlaceholder('输入 4 位房间码').fill(roomCode)
  await pageC.getByRole('button', { name: '加入房间' }).click()
  await expect(pageC.locator('.room-code b')).toHaveText(roomCode)
  await pageC.locator('.modal-close').click()
  await pageC.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().onlineSwap(2)
  })
  await expect
    .poll(() =>
      pageC.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        return mod.useJunqi.getState().mySeat
      }),
    )
    .toBe(2)
  await pageA.getByRole('button', { name: '完成调度' }).click()
  await pageC.getByRole('button', { name: '完成调度' }).click()
  await expect(pageA.locator('.mode-chip', { hasText: '联机双人' })).toBeVisible()
  await pageA.waitForTimeout(700)
  const audioBefore = await pageA.evaluate(
    () => (globalThis as unknown as { __audioStarts?: number }).__audioStarts ?? -1,
  )

  // 让旧标签页卡顿，模拟后台节流期间新标签页完成同令牌接管
  const blocked = pageA.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const end = performance.now() + 2500
        while (performance.now() < end) {
          // 阻塞主线程
        }
        resolve(true)
      }),
  )
  await new Promise((resolve) => setTimeout(resolve, 250))
  const pageB = await contextA.newPage()
  await pageB.goto('/')
  await expect
    .poll(() =>
      pageB.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        const state = mod.useJunqi.getState()
        return `${state.roomId ?? ''}:${state.mySeat ?? ''}`
      }),
    )
    .toBe(`${roomCode}:0`)
  await blocked

  await expect(pageA.locator('.toast')).toContainText('其他标签页')
  await pageA.waitForTimeout(350)
  const audioAfter = await pageA.evaluate(
    () => (globalThis as unknown as { __audioStarts?: number }).__audioStarts ?? -1,
  )
  // 旧标签页只是被接管退出，服务端未判其逃跑，不应播放失败音效
  expect(audioAfter).toBe(audioBefore)
  const oldTab = await pageA.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const current = mod.useJunqi.getState()
    return {
      roomId: current.roomId,
      mode: current.settings.mode,
      sharedMode: (JSON.parse(localStorage.getItem('junqi.settings.v2') ?? '{}') as { mode?: string })
        .mode,
      hasRoomRecord: Boolean(localStorage.getItem('junqi.online.room')),
    }
  })
  expect(oldTab.roomId).toBeNull()
  expect(oldTab.mode).toBe('hotseat')
  expect(oldTab.sharedMode).toBe('online')
  expect(oldTab.hasRoomRecord).toBe(true)

  // 新标签页刷新后仍能从共享记录恢复同一联机座位与进行中对局
  await pageB.reload()
  await expect
    .poll(() =>
      pageB.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        const state = mod.useJunqi.getState()
        return `${state.roomId ?? ''}:${state.mySeat ?? ''}:${state.roomStatus ?? ''}`
      }),
    )
    .toBe(`${roomCode}:0:play`)
  await contextA.close()
  await contextC.close()
})
