import { readFileSync } from 'node:fs'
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
  animationLevel: 'full',
  battleFxLevel: 'full',
  lowPerformanceMode: false,
  battleResultCard: false,
  battleRuleHints: false,
  theme: 'classic',
  pieceSkin: 'theme',
  materialTexture: false,
  avatarAnimate: false,
  characterDialogue: false,
  showMovedMarker: false,
  uiScale: 1,
  pieceFontSize: 'medium',
  highContrast: false,
  volumes: { move: 1, battle: 1, countdown: 1 },
}

async function openWithSettings(page: Page) {
  await page.addInitScript((settings) => {
    localStorage.setItem('junqi.settings.v2', JSON.stringify(settings))
  }, BASE_SETTINGS)
  await page.goto('/')
}

async function startHotseatGame(page: Page) {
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

async function injectReplayState(page: Page) {
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    if (!state.game) throw new Error('当前没有可用的对局棋盘')
    const base = structuredClone(state.game)
    base.winner = null
    base.turn = 0
    base.moveCount = 0
    base.eliminated = { 0: false, 1: false, 2: false, 3: false }
    base.revealedFlags = { 0: false, 1: false, 2: false, 3: false }
    base.record = null
    const makeRecord = (index: number, seat: 0 | 1 | 2 | 3, patch: Record<string, unknown>) => ({
      index,
      seat,
      from: 'k2-1',
      to: 'k2-2',
      pieceType: 'companyCommander',
      pieceId: `p${index}`,
      capturedType: null,
      capturedOwner: null,
      outcome: 'move',
      commanderDown: false,
      ...patch,
    })
    const timeline = [structuredClone(base)]
    timeline.push({
      ...structuredClone(base),
      moveCount: 1,
      record: makeRecord(1, 0, {}),
    })
    timeline.push({
      ...structuredClone(base),
      moveCount: 2,
      // 司令阵亡才会亮旗：第 2 步同时是吃子 + 亮旗
      revealedFlags: { 0: true, 1: false, 2: false, 3: false },
      record: makeRecord(2, 1, {
        outcome: 'attackerWins',
        capturedType: 'commander',
        capturedOwner: 0,
        commanderDown: true,
      }),
    })
    timeline.push({
      ...structuredClone(base),
      moveCount: 3,
      // 第 3 步夺旗导致 1 号出局，但亮旗状态沿用第 2 步，不新增亮旗事件
      eliminated: { 0: false, 1: true, 2: false, 3: false },
      revealedFlags: { 0: true, 1: false, 2: false, 3: false },
      record: makeRecord(3, 2, {
        outcome: 'flagCaptured',
        capturedType: 'flag',
        capturedOwner: 1,
        flagDown: true,
      }),
    })
    timeline.push({
      ...structuredClone(base),
      moveCount: 4,
      eliminated: { 0: false, 1: true, 2: false, 3: false },
      revealedFlags: { 0: true, 1: false, 2: false, 3: false },
      record: makeRecord(4, 0, {}),
    })
    const last = {
      ...structuredClone(base),
      moveCount: 5,
      eliminated: { 0: false, 1: true, 2: false, 3: false },
      revealedFlags: { 0: true, 1: false, 2: false, 3: false },
      winner: 0 as const,
      record: makeRecord(5, 2, {}),
    }
    timeline.push(last)
    const events = [
      { id: 1, step: 1, text: '青衫客 请求求和', kind: 'draw', seat: 0 },
      { id: 2, step: 2, text: '沙鸥 投降，退出本局', kind: 'surrender', seat: 1 },
      { id: 3, step: 3, text: '北辰 出局', kind: 'eliminate', seat: 2 },
    ]
    mod.useJunqi.setState({
      stage: 'end',
      game: structuredClone(last),
      timeline,
      marks: {},
      replayIndex: 0,
      replayForward: false,
      replayOrigin: 'archive',
      replaySpeed: 1,
      replayEvents: events,
      currentReplayId: null,
      importedReplayName: null,
      autoPlay: false,
      comments: {},
      perspective: 0,
      modal: 'none',
      selected: null,
      legalTargets: [],
      effect: null,
      handoff: null,
      systemLogs: ['本局结束：青衫客、北辰 一方获胜'],
    })
  })
}

test('复盘支持倍速、四类关键事件跳转、战报筛选定位与键盘快捷键', async ({
  page,
}) => {
  await openWithSettings(page)
  await startHotseatGame(page)
  await injectReplayState(page)

  const stepPanel = page.locator('.step-panel')
  await expect(stepPanel).toBeVisible()
  await expect(page.locator('.step-count')).toHaveText('0 / 5')

  // 倍速切换只改变后续等待间隔，不重置当前步
  await page.getByRole('button', { name: '播放速度 2 倍' }).click()
  await expect(page.getByRole('button', { name: '播放速度 2 倍' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    return mod.useJunqi.getState().replaySpeed
  })).toBe(2)
  await expect(page.locator('.step-count')).toHaveText('0 / 5')

  // 四类关键事件数量与跳转
  await expect(page.locator('.step-key-tab[data-key-type="capture"]')).toContainText('2')
  await expect(page.locator('.step-key-tab[data-key-type="reveal"]')).toContainText('1')
  await expect(page.locator('.step-key-tab[data-key-type="eliminate"]')).toContainText('1')
  await expect(page.locator('.step-key-tab[data-key-type="flag"]')).toContainText('1')

  // 亮旗只落在第 2 步司令阵亡，第 3 步夺旗不算亮旗
  await page.locator('.step-key-tab[data-key-type="reveal"]').click()
  await page.getByRole('button', { name: '下一处关键事件' }).click()
  await expect(page.locator('.step-count')).toHaveText('2 / 5')

  await page.locator('.step-key-tab[data-key-type="flag"]').click()
  await page.getByRole('button', { name: '下一处关键事件' }).click()
  await expect(page.locator('.step-count')).toHaveText('3 / 5')
  await expect(page.getByRole('button', { name: '下一处关键事件' })).toBeDisabled()
  // 当前已是唯一的夺旗步，前后循环目标都是自身，按钮保持禁用
  await expect(page.getByRole('button', { name: '上一处关键事件' })).toBeDisabled()

  // 吃子有两处：循环跳转可从最后一处回到第一处，也能从第一处回到最后一处
  await page.locator('.step-key-tab[data-key-type="capture"]').click()
  await page.getByRole('button', { name: '上一处关键事件' }).click()
  await expect(page.locator('.step-count')).toHaveText('2 / 5')
  await expect(page.getByRole('button', { name: '上一处关键事件' })).toBeEnabled()
  await page.getByRole('button', { name: '上一处关键事件' }).click()
  await expect(page.locator('.step-count')).toHaveText('3 / 5')
  // 从最后一处点「下一处」回到第一处：先回到第一处前一步，再按前进方向进入第一处，确保重播该步走子动画
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const w = window as unknown as {
      __replaySeen: Array<{ index: number | null; forward: boolean }>
      __unsubReplay?: () => void
    }
    w.__replaySeen = []
    w.__unsubReplay = mod.useJunqi.subscribe((state, previous) => {
      if (state.replayIndex !== previous.replayIndex) {
        w.__replaySeen.push({ index: state.replayIndex, forward: state.replayForward })
      }
    })
  })
  await page.getByRole('button', { name: '下一处关键事件' }).click()
  await expect(page.locator('.step-count')).toHaveText('2 / 5')
  await expect(page.locator('.board')).not.toHaveClass(/is-replay-back/)
  expect(await page.evaluate(() => {
    const w = window as unknown as {
      __replaySeen: Array<{ index: number | null; forward: boolean }>
    }
    return w.__replaySeen
  })).toEqual([
    { index: 1, forward: false },
    { index: 2, forward: true },
  ])
  await page.evaluate(() => {
    const w = window as unknown as { __unsubReplay?: () => void }
    w.__unsubReplay?.()
  })
  await page.getByRole('button', { name: '下一处关键事件' }).click()
  await expect(page.locator('.step-count')).toHaveText('3 / 5')
  await page.getByRole('button', { name: '下一处关键事件' }).click()
  await expect(page.locator('.step-count')).toHaveText('2 / 5')
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().setReplayIndex(0)
  })
  await expect(page.locator('.step-count')).toHaveText('0 / 5')

  // 方向键步进；步进后空格恢复 / 暂停自动播放
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.step-count')).toHaveText('2 / 5')
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.step-count')).toHaveText('1 / 5')

  // 焦点在「下一步」按钮上按 Space：应触发按钮原生点击步进，不抢占为自动播放
  await page.getByRole('button', { name: '下一步', exact: true }).focus()
  await page.keyboard.press('Space')
  await expect(page.locator('.step-count')).toHaveText('2 / 5')
  expect(
    await page.evaluate(async () => {
      const mod = await import('/src/store/gameStore.ts')
      return mod.useJunqi.getState().autoPlay
    }),
  ).toBe(false)

  await page.getByRole('button', { name: '播放速度 2 倍' }).click()
  // 先让播放速度按钮失焦，再按 Space 切换全局自动播放
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Space')
  await expect.poll(
    async () =>
      page.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        const current = mod.useJunqi.getState()
        return { autoPlay: current.autoPlay, replayIndex: current.replayIndex }
      }),
    { timeout: 2500 },
  ).toMatchObject({ autoPlay: true })
  await expect.poll(
    async () =>
      page.evaluate(async () => {
        const mod = await import('/src/store/gameStore.ts')
        return mod.useJunqi.getState().replayIndex
      }),
    { timeout: 2000 },
  ).toBeGreaterThanOrEqual(2)
  await page.keyboard.press('Space')
  expect(await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    return mod.useJunqi.getState().autoPlay
  })).toBe(false)

  // 定位到最后一步查看看完整战报，再筛选
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().setReplayIndex(5)
  })
  await expect(page.locator('.step-count')).toHaveText('5 / 5')
  const logLines = page.locator('.log-body .log-line')
  // 5 条走子 + 3 条事件 + 1 条终局结算
  await expect(logLines).toHaveCount(9)

  const filter = (label: string) => page.locator('.log-filter', { hasText: label })
  await filter('吃子').click()
  await expect(logLines).toHaveCount(2)
  await expect(page.locator('.log-line.log-jump[data-step="2"]')).toHaveCount(1)
  await expect(page.locator('.log-line.log-jump[data-step="3"]')).toHaveCount(1)

  await filter('系统事件').click()
  await expect(logLines).toHaveCount(4)
  await expect(page.locator('.log-line.system')).toHaveCount(4)
  await expect(page.locator('.log-body')).toContainText('沙鸥 投降，退出本局')

  await filter('我的阵营').click()
  await expect(logLines).toHaveCount(8)
  await expect(page.locator('.log-body')).not.toContainText('沙鸥 投降，退出本局')
  await expect(page.locator('.log-body')).toContainText('北辰 出局')

  await filter('全部').click()
  await expect(logLines).toHaveCount(9)

  // 点击战报条目直接跳到对应棋盘局面并暂停自动播放
  await page.locator('.log-line.log-jump[data-step="2"][data-log-kind="record"]').click()
  await expect(page.locator('.step-count')).toHaveText('2 / 5')
  const active = page.locator('.log-line.log-jump.active')
  await expect(active.first()).toHaveAttribute('data-step', '2')
  expect(await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const current = mod.useJunqi.getState()
    return { replayIndex: current.replayIndex, autoPlay: current.autoPlay }
  })).toEqual({ replayIndex: 2, autoPlay: false })

  await page.locator('.log-line.log-jump[data-step="1"][data-log-kind="event"]').click()
  await expect(page.locator('.step-count')).toHaveText('1 / 5')
})

test('结算自动收录最近对局，并支持重命名、收藏、导出、再次打开与删除', async ({
  page,
}) => {
  await openWithSettings(page)
  await startHotseatGame(page)

  // 让本地热座对局满足 20 步限制，再让 0 号位投降触发正常结算
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    if (!state.game) throw new Error('当前没有进行中的对局')
    const game = structuredClone(state.game)
    game.moveCount = 25
    game.turn = 0
    game.winner = null
    game.eliminated = { 0: false, 1: false, 2: true, 3: false }
    mod.useJunqi.setState({ game, handoff: null })
    mod.useJunqi.getState().surrender()
  })

  await expect(page.locator('.modal')).toBeVisible()
  await page.locator('.modal').getByRole('button', { name: '最近对局' }).click()
  const row = page.locator('.replay-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('本地四人')
  await expect(row).toContainText('步')
  await expect(row).toContainText('获胜')

  // 自动收录写入独立的归档存储键
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('junqi.replays.v1') ?? '[]') as Array<Record<string, unknown>>,
  )
  expect(stored).toHaveLength(1)
  expect(stored[0].favorite).toBe(false)
  expect(Array.isArray(stored[0].timeline)).toBe(true)
  const timelineLength = (stored[0].timeline as unknown[]).length

  // 重命名
  await row.getByRole('button', { name: '重命名' }).click()
  const nameInput = row.locator('input[aria-label="对局名称"]')
  await nameInput.fill('决胜局')
  await row.getByRole('button', { name: '保存', exact: true }).click()
  await expect(row.locator('.replay-name')).toHaveText('决胜局')

  // 收藏
  await row.getByRole('button', { name: '收藏', exact: true }).click()
  await expect(row.getByRole('button', { name: '取消收藏' })).toBeVisible()
  await expect(row).toHaveClass(/favorite/)

  // 导出归档对局，文件包含名称、收藏状态与完整时间线
  const downloadPromise = page.waitForEvent('download')
  await row.getByRole('button', { name: '导出' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toContain('决胜局')
  const filePath = await download.path()
  expect(filePath).toBeTruthy()
  const exported = JSON.parse(readFileSync(filePath as string, 'utf8')) as Record<
    string,
    unknown
  >
  expect(exported.kind).toBe('replay')
  expect(exported.name).toBe('决胜局')
  expect(exported.favorite).toBe(true)
  expect(exported.perspective).toBe(0)
  expect((exported.timeline as unknown[]).length).toBe(timelineLength)

  // 再次打开归档复盘：归档复盘不重复显示「退出复盘」，用「新开一局」回到布阵
  await row.getByRole('button', { name: '打开复盘' }).click()
  await expect(page.locator('.modal')).toBeHidden()
  await expect(page.locator('.mode-chip', { hasText: '复盘' })).toBeVisible()
  await expect(page.locator('.step-panel')).toBeVisible()
  await expect(page.locator('.step-count')).toHaveText(`0 / ${timelineLength - 1}`)
  await expect(page.getByRole('button', { name: '退出复盘' })).toHaveCount(0)
  await page.getByRole('button', { name: '下一步' }).click()
  await expect(page.locator('.step-count')).toHaveText(
    `${timelineLength - 1} / ${timelineLength - 1}`,
  )
  await expect(page.locator('.log-body')).toContainText('投降')
  await page.getByRole('button', { name: '新开一局' }).click()
  await expect(page.locator('.setup-tag')).toContainText('布阵阶段')
  await expect(page.locator('.step-panel .step-locked')).toContainText('对局结束后可查看复盘')

  // 刷新后归档仍在，名称与收藏状态保留
  await page.reload()
  await page.getByRole('button', { name: '最近对局' }).click()
  const persistedRow = page.locator('.replay-row')
  await expect(persistedRow).toHaveCount(1)
  await expect(persistedRow.locator('.replay-name')).toHaveText('决胜局')
  await expect(persistedRow.getByRole('button', { name: '取消收藏' })).toBeVisible()

  // 二次确认删除
  await persistedRow.getByRole('button', { name: '删除', exact: true }).click()
  await expect(persistedRow).toContainText('确认删除？')
  await persistedRow.getByRole('button', { name: '确认删除' }).click()
  await expect(page.locator('.replay-empty')).toContainText('暂无最近对局')
  const afterDelete = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('junqi.replays.v1') ?? '[]') as unknown[],
  )
  expect(afterDelete).toHaveLength(0)

  // 导出的复盘可重新调入（保留名称、收藏状态、事件与视角），并可手动收录到最近对局
  await page.locator('.replay-modal-foot').getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: '调入复盘' }).click()
  await page.locator('.modal input[type="file"]').setInputFiles(filePath as string)
  await expect(page.locator('.modal')).toBeHidden()
  await expect(page.locator('.mode-chip', { hasText: '复盘' })).toBeVisible()
  await expect(page.locator('.step-count')).toHaveText(`0 / ${timelineLength - 1}`)
  await page.getByRole('button', { name: '下一步' }).click()
  await expect(page.locator('.log-body')).toContainText('投降')
  await page.getByRole('button', { name: '最近对局' }).click()
  await page.getByRole('button', { name: '收录当前复盘' }).click()
  const reimportedRow = page.locator('.replay-row')
  await expect(reimportedRow).toHaveCount(1)
  await expect(reimportedRow.locator('.replay-name')).toHaveText('决胜局')
  await expect(reimportedRow.getByRole('button', { name: '取消收藏' })).toBeVisible()
  await expect(reimportedRow).toContainText('导入复盘')
})

test('本地对局进行中打开最近对局不会覆盖当前对局或清空自动存档', async ({ page }) => {
  await openWithSettings(page)
  await startHotseatGame(page)
  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const state = mod.useJunqi.getState()
    if (!state.game) throw new Error('当前没有进行中的对局')
    const game = structuredClone(state.game)
    game.moveCount = 25
    game.turn = 0
    game.winner = null
    game.eliminated = { 0: false, 1: false, 2: true, 3: false }
    mod.useJunqi.setState({ game, handoff: null })
    mod.useJunqi.getState().surrender()
  })
  await expect(page.locator('.modal')).toBeVisible()
  await page.locator('.modal').getByRole('button', { name: '再来一局' }).click()
  await startHotseatGame(page)
  await expect
    .poll(() => page.evaluate(() => Boolean(localStorage.getItem('junqi.autosave.v1'))))
    .toBe(true)

  await page.getByRole('button', { name: '最近对局' }).click()
  const row = page.locator('.replay-row')
  await expect(row).toHaveCount(1)
  await row.getByRole('button', { name: '打开复盘' }).click()
  await expect(page.locator('.toast')).toContainText('对局进行中不能打开最近对局')
  await expect(page.locator('.mode-chip', { hasText: '本地四人' })).toBeVisible()
  const state = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const current = mod.useJunqi.getState()
    return {
      stage: current.stage,
      replayOrigin: current.replayOrigin,
      hasAutosave: Boolean(localStorage.getItem('junqi.autosave.v1')),
    }
  })
  expect(state.stage).toBe('play')
  expect(state.replayOrigin).toBeNull()
  expect(state.hasAutosave).toBe(true)
})

test('调入空棋盘等畸形复盘 JSON 被拒绝，不进入空白复盘', async ({ page }) => {
  await openWithSettings(page)
  await page.getByRole('button', { name: '调入复盘' }).click()
  await page.locator('.modal input[type="file"]').setInputFiles({
    name: 'broken-replay.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ kind: 'replay', version: 1, timeline: [{ board: {} }] }),
    ),
  })
  await expect(page.locator('.toast')).toContainText('复盘文件格式不正确')
  await expect(page.locator('.mode-chip', { hasText: '布阵阶段' })).toBeVisible()
  const state = await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    const current = mod.useJunqi.getState()
    return { stage: current.stage, replayOrigin: current.replayOrigin }
  })
  expect(state.stage).toBe('setup')
  expect(state.replayOrigin).toBeNull()
})

test('移动端复盘工具栏与战报抽屉可用，点击战报保持抽屉打开', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openWithSettings(page)
  await startHotseatGame(page)
  await injectReplayState(page)

  await expect(page.locator('.scene.mobile')).toBeVisible()
  const stepPanel = page.locator('.step-panel')
  await expect(stepPanel).toBeVisible()
  await expect(page.getByRole('button', { name: '播放速度 0.5 倍' })).toBeVisible()
  await expect(page.getByRole('button', { name: '下一处关键事件' })).toBeVisible()
  // 移动端不显示键盘提示，工具栏不超出屏幕宽度
  await expect(page.locator('.step-hint')).toBeHidden()
  const panelBox = await stepPanel.boundingBox()
  expect(panelBox).not.toBeNull()
  expect(panelBox!.x).toBeGreaterThanOrEqual(-1)
  expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(391)

  await page.evaluate(async () => {
    const mod = await import('/src/store/gameStore.ts')
    mod.useJunqi.getState().setReplayIndex(5)
  })
  await expect(page.locator('.step-count')).toHaveText('5 / 5')
  await page.getByRole('button', { name: '战报' }).click()
  await expect(page.locator('.scene')).toHaveClass(/show-stats/)
  await page.locator('.log-filter', { hasText: '系统事件' }).click()
  await expect(page.locator('.log-body .log-line')).toHaveCount(4)
  await page.locator('.log-line.log-jump[data-step="2"]').click()
  await expect(page.locator('.step-count')).toHaveText('2 / 5')
  // 点击战报定位后移动端战报抽屉保持打开
  await expect(page.locator('.scene')).toHaveClass(/show-stats/)
  await expect(page.locator('.log-line.log-jump.active').first()).toHaveAttribute('data-step', '2')
})