import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 端到端测试由 Playwright 运行，不进入 Vitest
    exclude: ['e2e/**', 'node_modules/**', 'dist/**', 'server/data/**'],
  },
})
