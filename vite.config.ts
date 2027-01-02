import react from '@vitejs/plugin-react'
import type { Server as HttpServer } from 'node:http'
import { defineConfig, type Plugin } from 'vite'
import { attachJunqiServer } from './server/roomServer.ts'

const TUNNEL_SUFFIXES = ['.cpolar.top', '.cpolar.cn']

const isTunnelHost = (host: string | undefined): boolean => {
  const name = (host ?? '').split(':')[0]?.toLowerCase() ?? ''
  return TUNNEL_SUFFIXES.some((suffix) => name.endsWith(suffix))
}

// 穿透代理在异常断线时可能向 HMR 连接发送非法的 1006 关闭帧，导致 Vite 报
// "Invalid WebSocket frame: invalid status code 1006"。穿透页面不需要热更新，
// 因此在浏览器端跳过 HMR 连接，服务端同时拒绝来自穿透域名的 HMR 升级。
const TUNNEL_HMR_STUB = `(function () {
  var host = location.hostname.toLowerCase()
  if (!(host.endsWith('.cpolar.top') || host.endsWith('.cpolar.cn'))) return
  var Native = window.WebSocket
  if (!Native) return
  function TunnelWebSocket(url, protocols) {
    var list = protocols == null ? '' : String(protocols)
    if (list.indexOf('vite-hmr') !== -1 || list.indexOf('vite-ping') !== -1) {
      this.url = String(url)
      this.readyState = 0
      this.addEventListener = function () {}
      this.removeEventListener = function () {}
      this.close = function () {}
      this.send = function () {}
      return
    }
    return new Native(url, protocols)
  }
  TunnelWebSocket.prototype = Native.prototype
  TunnelWebSocket.CONNECTING = 0
  TunnelWebSocket.OPEN = 1
  TunnelWebSocket.CLOSING = 2
  TunnelWebSocket.CLOSED = 3
  window.WebSocket = TunnelWebSocket
})()`

const tunnelHmrPlugin = (): Plugin => ({
  name: 'junqi-tunnel-hmr',
  apply: 'serve',
  transformIndexHtml(html) {
    return {
      html,
      tags: [{ tag: 'script', children: TUNNEL_HMR_STUB, injectTo: 'head-prepend' }],
    }
  },
  configureServer(server) {
    const httpServer = server.httpServer
    if (!httpServer) return
    // prependListener 保证在 Vite 自己的 HMR 升级处理之前执行
    ;(httpServer as HttpServer).prependListener('upgrade', (request, socket) => {
      const protocol = request.headers['sec-websocket-protocol']
      if (typeof protocol !== 'string') return
      if (!protocol.includes('vite-hmr') && !protocol.includes('vite-ping')) return
      if (!isTunnelHost(request.headers.host)) return
      // 去掉协议标记后 Vite 会忽略该升级请求，避免收到穿透代理伪造的关闭帧
      delete request.headers['sec-websocket-protocol']
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      socket.destroy()
    })
  },
})

// https://vite.dev/config/
export default defineConfig({
  // 允许 cpolar 等内网穿透域名访问开发服务器
  server: {
    allowedHosts: TUNNEL_SUFFIXES,
  },
  preview: {
    allowedHosts: TUNNEL_SUFFIXES,
  },
  plugins: [
    react(),
    tunnelHmrPlugin(),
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
  build: {
    // 纯构建期拆包（不改变运行时加载顺序）：隔离 React 运行时、棋类引擎与静态内容数据，
    // 将入口 chunk 控制在 500kB 告警阈值以内，并避免首屏因单个大 chunk 阻塞。
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'react-vendor'
          }
          if (id.includes('/src/game/')) return 'game-engine'
          if (id.includes('/src/content/')) return 'content-data'
          return undefined
        },
      },
    },
  },
})
