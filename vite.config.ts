import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { attachJunqiServer } from './server/roomServer'

// https://vite.dev/config/
export default defineConfig({
  // 允许 cpolar 等内网穿透域名访问开发服务器
  server: {
    allowedHosts: ['.cpolar.top', '.cpolar.cn'],
  },
  preview: {
    allowedHosts: ['.cpolar.top', '.cpolar.cn'],
  },
  plugins: [
    react(),
    {
      name: 'junqi-online',
      configureServer(server) {
        if (server.httpServer) attachJunqiServer(server.httpServer)
      },
      configurePreviewServer(server) {
        if (server.httpServer) attachJunqiServer(server.httpServer)
      },
    },
  ],
})
