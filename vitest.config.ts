import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 端到端测试由 Playwright 运行，不进入 Vitest
    exclude: ['e2e/**', 'node_modules/**', 'dist/**', 'server/data/**'],
    // 重型 AI 自对弈测试在并发争抢 CPU 时容易接近 5s 默认上限，放宽超时并限制并行 Worker
    testTimeout: 20000,
    maxWorkers: 4,
  },
})
