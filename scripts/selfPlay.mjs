import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { createServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BLOCK_PATTERN = /(export const DEFAULT_AI_TUNING: AiTuning = \{)([\s\S]*?)(\n\})/

const formatTuningValue = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`非法调参权重：${String(value)}`)
  }
  return String(Number(value.toFixed(4)))
}

// 把最优权重与搜索参数写回 aiTuning.ts 的默认配置块，保留其余注释与格式
export const applyTuningSource = (source, tuning) => {
  const match = BLOCK_PATTERN.exec(source)
  if (!match) throw new Error('未找到 DEFAULT_AI_TUNING 配置块')
  let block = match[2]
  for (const [key, value] of Object.entries(tuning)) {
    if (typeof value !== 'number') continue
    const keyPattern = new RegExp(`(${key}:\\s*)(-?\\d+(?:\\.\\d+)?)`)
    if (!keyPattern.test(block)) throw new Error(`未找到默认权重字段：${key}`)
    block = block.replace(keyPattern, `$1${formatTuningValue(value)}`)
  }
  const next = source.replace(BLOCK_PATTERN, (_, start, _body, end) => `${start}${block}${end}`)
  return { source: next, changed: next !== source }
}

const parseArgs = () => {
  const args = new Map()
  for (const arg of process.argv.slice(2)) {
    if (!arg.startsWith('--')) continue
    const [key, value] = arg.slice(2).split('=')
    args.set(key, value ?? 'true')
  }
  return args
}

const numberArg = (args, key, fallback) => {
  const raw = args.get(key)
  if (raw === undefined) return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

// 严格正整数参数：非法值直接抛错，避免日志与真实执行局数不一致
export const positiveIntegerArg = (args, key, fallback) => {
  const raw = args.get(key)
  if (raw === undefined) return fallback
  if (!/^[1-9]\d*$/.test(raw ?? '')) {
    throw new Error(`--${key} 必须为正整数，收到 ${JSON.stringify(raw)}`)
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`--${key} 必须为正整数，收到 ${JSON.stringify(raw)}`)
  }
  return value
}

// 校验 --only 中的候选 ID；未知 ID 报错而非静默回退只跑 baseline
export const validateOnlyCandidates = (onlyRaw, candidates) => {
  if (onlyRaw === undefined) return null
  if (onlyRaw === 'true' || !onlyRaw.trim()) {
    throw new Error('--only 需要指定至少一个候选 ID')
  }
  const ids = onlyRaw.split(',').map((id) => id.trim())
  if (ids.some((id) => !id)) {
    throw new Error(`--only 含空候选 ID：${JSON.stringify(onlyRaw)}`)
  }
  const known = new Set(candidates.map((candidate) => candidate.id))
  const unknown = ids.filter((id) => !known.has(id))
  if (unknown.length > 0) {
    throw new Error(
      `未知 --only 候选 ID：${unknown.join(', ')}；可用候选：${[...known].join(', ')}`,
    )
  }
  return new Set(ids)
}

const booleanArg = (args, key) => args.has(key) && args.get(key) !== 'false'

export const applyBestTuningToFile = async (filePath, tuning, options = {}) => {
  const source = await readFile(filePath, 'utf8')
  const next = applyTuningSource(source, tuning)
  if (next.changed && !options.dryRun) await writeFile(filePath, next.source, 'utf8')
  return next.changed
}

const runWorkerBatch = (rootDir, candidates, options, baselineOutcomes, onProgress) =>
  new Promise((resolvePromise, rejectPromise) => {
    const worker = new Worker(new URL('./selfPlayWorker.mjs', import.meta.url), {
      workerData: { root: rootDir, candidates, options, baselineOutcomes },
    })
    let settled = false
    worker.on('message', (message) => {
      if (message.progress) {
        onProgress?.(message.progress)
        return
      }
      settled = true
      if (message.error) rejectPromise(new Error(message.error))
      else resolvePromise(message.results ?? [])
    })
    worker.once('error', (error) => {
      if (!settled) rejectPromise(error)
    })
    worker.once('exit', (code) => {
      if (!settled && code !== 0) rejectPromise(new Error(`自对弈 Worker 退出码 ${code}`))
    })
  })

const logProgress = (progress) => {
  process.stderr.write(
    `[selfplay] ${progress.candidateId} ${progress.game}/${progress.games} 局完成：${progress.moves} 步，${(progress.durationMs / 1000).toFixed(1)}s\n`,
  )
}

const evaluateCandidates = async (mod, candidates, options, jobs, onProgress) => {
  if (jobs <= 1) return mod.runOfflineTuning({ ...options, candidates, onProgress })
  const baselineCandidate = candidates.find((candidate) => candidate.id === 'baseline') ?? {
    id: 'baseline',
    tuning: {},
  }
  const prepared = mod.prepareBaselineEvaluation(baselineCandidate, { ...options, onProgress })
  const tasks = candidates.filter((candidate) => candidate.id !== 'baseline')
  if (tasks.length === 0) {
    return mod.finalizeOfflineTuning([prepared.result], { ...options, candidates })
  }
  const workerCount = Math.min(jobs, tasks.length)
  const chunks = Array.from({ length: workerCount }, (_, workerIndex) =>
    tasks.filter((_, index) => index % workerCount === workerIndex),
  )
  const batches = await Promise.all(
    chunks.map((chunk) =>
      runWorkerBatch(root, chunk, options, prepared.outcomes, onProgress),
    ),
  )
  return mod.finalizeOfflineTuning([prepared.result, ...batches.flat()], {
    ...options,
    candidates,
  })
}

const main = async () => {
  const args = parseArgs()
  const apply = booleanArg(args, 'apply')
  const dryRun = booleanArg(args, 'dry-run')
  const force = booleanArg(args, 'force')
  const jobs = positiveIntegerArg(args, 'jobs', 1)
  const gamesPerCandidate = positiveIntegerArg(args, 'games', 10)
  const minGames = numberArg(args, 'minGames', 10)
  const minDelta = numberArg(args, 'minDelta', 0)
  const truncationRaw = args.get('truncation') ?? 'material'
  const truncationScoring = truncationRaw === 'draw' ? 'draw' : 'material'
  let closeModule = async () => {}
  let mod
  try {
    // 新版 Node 支持直接导入 TypeScript；失败时回退到 Vite SSR
    mod = await import(pathToFileURL(resolve(root, 'src/game/aiSelfPlay.ts')).href)
  } catch {
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'error',
      server: { middlewareMode: true, hmr: false },
      appType: 'custom',
    })
    closeModule = () => server.close()
    mod = await server.ssrLoadModule('/src/game/aiSelfPlay.ts')
  }
  try {
    const baseOptions = {
      seed: numberArg(args, 'seed', 1),
      gamesPerCandidate: mod.resolvePositiveGames(gamesPerCandidate),
      difficulty: args.get('difficulty') ?? 'mcts',
      visibility: args.get('visibility') ?? 'dark',
      timeBudgetMs: numberArg(args, 'budget', 1600),
      maxMoves: numberArg(args, 'maxMoves', 320),
      fixedIterations: args.has('fixedIterations')
        ? numberArg(args, 'fixedIterations', 4000)
        : undefined,
      confidenceZ: numberArg(args, 'confidenceZ', 1.96),
      truncationScoring,
      minDelta,
    }

    let candidates = mod.DEFAULT_TUNING_CANDIDATES
    const only = validateOnlyCandidates(args.get('only'), candidates)
    if (only) {
      candidates = mod.DEFAULT_TUNING_CANDIDATES.filter((candidate) => only.has(candidate.id))
      // 自动前置 baseline 作为对照（仅在 --only 明确指定合法候选时）
      if (!candidates.some((candidate) => candidate.id === 'baseline')) {
        const baseline =
          mod.DEFAULT_TUNING_CANDIDATES.find((candidate) => candidate.id === 'baseline') ?? {
            id: 'baseline',
            tuning: {},
          }
        candidates = [baseline, ...candidates]
      }
    }

    const startedAt = Date.now()
    const stage = args.get('stage')
    const screenGames =
      stage === 'auto'
        ? Math.max(
            1,
            Math.floor(numberArg(args, 'screenGames', Math.min(4, baseOptions.gamesPerCandidate))),
          )
        : 0
    if (stage === 'auto') {
      process.stderr.write(
        `[selfplay] 开始：候选 ${candidates.length} 个，两阶段评估（初筛每候选 ${screenGames} 局；正式评估每候选 ${baseOptions.gamesPerCandidate} 局，实际局数取决于初筛存活候选数，最高 ${candidates.length * baseOptions.gamesPerCandidate} 局；difficulty=${baseOptions.difficulty}, jobs=${jobs}）；进度输出到 stderr，结果 JSON 输出到 stdout\n`,
      )
    } else {
      process.stderr.write(
        `[selfplay] 开始：候选 ${candidates.length} 个，每候选 ${baseOptions.gamesPerCandidate} 局，共 ${candidates.length * baseOptions.gamesPerCandidate} 局（difficulty=${baseOptions.difficulty}, jobs=${jobs}）；进度输出到 stderr，结果 JSON 输出到 stdout\n`,
      )
    }
    let result
    if (stage === 'auto') {
      const screenResult = await evaluateCandidates(
        mod,
        candidates,
        { ...baseOptions, gamesPerCandidate: screenGames },
        jobs,
        logProgress,
      )
      const survivorIds = new Set(['baseline'])
      for (const item of screenResult.results) {
        if (item.id === 'baseline') continue
        if (item.effectObserved === false) continue
        if ((item.scoreDelta ?? item.score) < -0.05) continue
        survivorIds.add(item.id)
      }
      const survivors = candidates.filter((candidate) => survivorIds.has(candidate.id))
      if (!survivors.some((candidate) => candidate.id === 'baseline')) {
        survivors.unshift({ id: 'baseline', tuning: {} })
      }
      process.stderr.write(`[selfplay] 初筛完成：${survivors.length} 个候选进入正式评估\n`)
      result = await evaluateCandidates(mod, survivors, baseOptions, jobs, logProgress)
      result.stage = {
        screenGames,
        finalGames: baseOptions.gamesPerCandidate,
        survivors: survivors.map((candidate) => candidate.id),
        screen: screenResult.results.map((item) => ({
          id: item.id,
          score: item.score,
          scoreDelta: item.scoreDelta,
          deltaLower: item.deltaLower,
          effectObserved: item.effectObserved,
        })),
      }
    } else {
      result = await evaluateCandidates(mod, candidates, baseOptions, jobs, logProgress)
    }
    process.stderr.write(`[selfplay] 全部完成，用时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s\n`)

    if (apply) {
      const relativeFile = 'src/game/aiTuning.ts'
      const decision = mod.decideAutoApply(result, { minGames, minDelta })
      const target = force ? result.best : result.recommended ?? result.best
      if (!force && !decision.apply) {
        result.applied = {
          file: relativeFile,
          skipped: true,
          candidate: target.id,
          reason: decision.reason + '，可增加 --force 写回最佳候选',
        }
      } else if (!force && target.id === 'baseline') {
        result.applied = {
          file: relativeFile,
          skipped: true,
          candidate: target.id,
          reason: '推荐候选为 baseline，无需修改默认参数',
        }
      } else {
        const changed = await applyBestTuningToFile(resolve(root, relativeFile), target.tuning, {
          dryRun,
        })
        result.applied = {
          file: relativeFile,
          candidate: target.id,
          tuning: target.tuning,
          changed,
          dryRun,
          ...(changed ? {} : { skipped: true, reason: '配置与当前默认值一致' }),
        }
      }
    }
    const reportPath = args.get('report')
    if (reportPath && reportPath !== 'true') {
      const targetPath = resolve(root, reportPath)
      await mkdir(dirname(targetPath), { recursive: true })
      await writeFile(targetPath, JSON.stringify(result, null, 2), 'utf8')
      result.report = reportPath
    }
    console.log(JSON.stringify(result, null, 2))
  } finally {
    await closeModule()
  }
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  await main().catch((error) => {
    process.stderr.write(`[selfplay] 错误：${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
