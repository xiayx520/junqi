import { createReadStream, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { attachJunqiServer } from './roomServer.ts'

// 部署环境应用目录通常只读且不持久：未显式配置数据目录时写入系统临时目录
if (!process.env.JUNQI_DATA_DIR?.trim()) {
  process.env.JUNQI_DATA_DIR = join(tmpdir(), 'junqi-data')
}

// 生产入口：同时提供 Vite 构建产物静态文件与 /ws 联机网关，监听 PORT（默认 8000）
const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

// 打包后 server.mjs 与前端构建产物位于同一输出目录
const staticRoot = dirname(fileURLToPath(import.meta.url))
const indexFile = resolve(staticRoot, 'index.html')

const contentTypeOf = (file: string): string =>
  MIME_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'

const resolveStaticFile = (pathname: string): string | null => {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const target = resolve(staticRoot, `.${decoded}`)
  if (target !== staticRoot && !target.startsWith(staticRoot + sep)) return null
  try {
    const stats = statSync(target)
    if (stats.isFile()) return target
    if (stats.isDirectory()) {
      const nestedIndex = resolve(target, 'index.html')
      if (nestedIndex.startsWith(staticRoot + sep) && statSync(nestedIndex).isFile()) {
        return nestedIndex
      }
    }
  } catch {
    // 目标不存在时继续走回退逻辑
  }
  // 非资源路径回退到单页入口
  if (!extname(decoded)) return indexFile
  return null
}

const sendNotFound = (response: ServerResponse) => {
  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  response.end('Not Found')
}

const serveStatic = (request: IncomingMessage, response: ServerResponse) => {
  const method = request.method ?? 'GET'
  if (method !== 'GET' && method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' })
    response.end()
    return
  }
  let pathname = '/'
  try {
    pathname = new URL(request.url ?? '/', 'http://localhost').pathname
  } catch {
    pathname = request.url ?? '/'
  }
  const file = resolveStaticFile(pathname)
  if (!file) {
    sendNotFound(response)
    return
  }
  let stats
  try {
    stats = statSync(file)
  } catch {
    sendNotFound(response)
    return
  }
  if (!stats.isFile()) {
    sendNotFound(response)
    return
  }
  const cacheControl = pathname.startsWith('/assets/')
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'
  response.writeHead(200, {
    'Content-Type': contentTypeOf(file),
    'Content-Length': stats.size,
    'Cache-Control': cacheControl,
  })
  if (method === 'HEAD') {
    response.end()
    return
  }
  const stream = createReadStream(file)
  stream.on('error', () => response.destroy())
  stream.pipe(response)
}

const parsePort = (value: string | undefined): number => {
  const port = Number(value)
  if (Number.isInteger(port) && port > 0 && port <= 65535) return port
  return 8000
}

const port = parsePort(process.env.PORT)
const server = createServer(serveStatic)
attachJunqiServer(server)

server.on('error', (error) => {
  console.error('[junqi] 服务启动失败：', error)
  process.exit(1)
})

server.listen(port, '0.0.0.0', () => {
  console.log(`[junqi] 生产服务已启动，监听 0.0.0.0:${port}`)
})

const shutdown = () => {
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}

process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
