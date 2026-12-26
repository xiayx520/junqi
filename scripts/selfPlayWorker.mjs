import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parentPort, workerData } from 'node:worker_threads'

let closeModule = async () => {}
let mod
try {
  // 新版 Node 支持直接导入 TypeScript；失败时回退到 Vite SSR
  mod = await import(pathToFileURL(resolve(workerData.root, 'src/game/aiSelfPlay.ts')).href)
} catch {
  const { createServer } = await import('vite')
  const server = await createServer({
    root: workerData.root,
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  })
  closeModule = () => server.close()
  mod = await server.ssrLoadModule('/src/game/aiSelfPlay.ts')
}

try {
  const results = []
  for (const candidate of workerData.candidates) {
    results.push(
      mod.evaluateTuningCandidate(
        candidate,
        {
          ...workerData.options,
          onProgress: (progress) => parentPort.postMessage({ progress }),
        },
        { baselineOutcomes: workerData.baselineOutcomes },
      ),
    )
  }
  parentPort.postMessage({ results })
} catch (error) {
  parentPort.postMessage({ error: String(error?.stack ?? error) })
} finally {
  await closeModule()
}
