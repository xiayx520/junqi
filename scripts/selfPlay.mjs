import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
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

const booleanArg = (args, key) => args.has(key) && args.get(key) !== 'false'

export const applyBestTuningToFile = async (filePath, tuning, options = {}) => {
  const source = await readFile(filePath, 'utf8')
  const next = applyTuningSource(source, tuning)
  if (next.changed && !options.dryRun) await writeFile(filePath, next.source, 'utf8')
  return next.changed
}

const main = async () => {
  const args = parseArgs()
  const apply = booleanArg(args, 'apply')
  const dryRun = booleanArg(args, 'dry-run')
  const force = booleanArg(args, 'force')
  const server = await createServer({
    root,
    logLevel: 'error',
    server: { middlewareMode: true },
    appType: 'custom',
  })
  try {
    const mod = await server.ssrLoadModule('/src/game/aiSelfPlay.ts')
    const result = mod.runOfflineTuning({
      seed: numberArg(args, 'seed', 1),
      gamesPerCandidate: numberArg(args, 'games', 2),
      difficulty: args.get('difficulty') ?? 'mcts',
      visibility: args.get('visibility') ?? 'dark',
      timeBudgetMs: numberArg(args, 'budget', 1600),
      maxMoves: numberArg(args, 'maxMoves', 240),
      fixedIterations: args.has('fixedIterations')
        ? numberArg(args, 'fixedIterations', 4000)
        : undefined,
      confidenceZ: numberArg(args, 'confidenceZ', 1.96),
    })
    if (apply) {
      const relativeFile = 'src/game/aiTuning.ts'
      const decision = mod.decideAutoApply(result)
      const target = force ? result.best : result.recommended ?? result.best
      const canApply = force || decision.apply || target.id === 'baseline'
      if (!canApply) {
        result.applied = {
          file: relativeFile,
          skipped: true,
          reason: decision.reason + '，可增加 --force 写回最佳候选',
          candidate: target.id,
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
    await server.close()
  }
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  await main()
}
