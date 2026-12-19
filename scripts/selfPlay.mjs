import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TUNING_KEYS = ['openingWeight', 'endgameKnowledgeWeight', 'tacticalWeight', 'styleWeight']
const BLOCK_PATTERN = /(export const DEFAULT_AI_TUNING: AiTuning = \{)([\s\S]*?)(\n\})/

const formatTuningValue = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`非法调参权重：${String(value)}`)
  }
  return String(Number(value.toFixed(4)))
}

// 把最优权重写回 aiTuning.ts 的默认配置块，保留其余注释与格式
export const applyTuningSource = (source, tuning) => {
  const match = BLOCK_PATTERN.exec(source)
  if (!match) throw new Error('未找到 DEFAULT_AI_TUNING 配置块')
  let block = match[2]
  for (const key of TUNING_KEYS) {
    if (!(key in tuning)) continue
    const keyPattern = new RegExp(`(${key}:\\s*)(-?\\d+(?:\\.\\d+)?)`)
    if (!keyPattern.test(block)) throw new Error(`未找到默认权重字段：${key}`)
    block = block.replace(keyPattern, `$1${formatTuningValue(tuning[key])}`)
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

export const applyBestTuningToFile = async (filePath, tuning) => {
  const source = await readFile(filePath, 'utf8')
  const next = applyTuningSource(source, tuning)
  if (next.changed) await writeFile(filePath, next.source, 'utf8')
  return next.changed
}

const main = async () => {
  const args = parseArgs()
  const applyValue = (args.get('apply') ?? '').toLowerCase()
  const apply = args.has('apply') && !['false', '0', 'no', 'off'].includes(applyValue)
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
    })
    if (apply) {
      const relativeFile = 'src/game/aiTuning.ts'
      const decision = mod.decideAutoApply(result)
      if (!decision.apply) {
        result.applied = {
          file: relativeFile,
          tuning: decision.tuning,
          changed: false,
          reason: decision.reason,
        }
      } else {
        const changed = await applyBestTuningToFile(resolve(root, relativeFile), decision.tuning)
        result.applied = {
          file: relativeFile,
          tuning: decision.tuning,
          changed,
          reason: changed ? decision.reason : `${decision.reason}（与当前配置一致，无需修改）`,
        }
      }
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
