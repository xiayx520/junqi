import { defineConfig } from 'vite'

// 生产服务端构建：把 server/prodServer.ts 与规则 / 房间模块打包成 dist/server.mjs
export default defineConfig({
  build: {
    ssr: 'server/prodServer.ts',
    outDir: 'dist',
    emptyOutDir: false,
    target: 'node20',
    minify: false,
    sourcemap: false,
    rollupOptions: {
      output: {
        entryFileNames: 'server.mjs',
      },
    },
  },
})
