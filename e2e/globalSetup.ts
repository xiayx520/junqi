import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'

const port = Number(process.env.JUNQI_E2E_PORT ?? 4173)

// 每轮 E2E 使用独立数据目录和服务进程；失败时也不复用本机开发服务。
export default async function globalSetup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'junqi-e2e-'))
  process.env.JUNQI_DATA_DIR = dataDir
  const server = await createServer({
    configFile: resolve(process.cwd(), 'vite.config.ts'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port, strictPort: true },
  })

  try {
    await server.listen()
  } catch (error) {
    await server.close()
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    throw error
  }

  return async () => {
    await server.close()
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}
