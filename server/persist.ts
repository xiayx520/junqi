import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import type { JunqiRoom } from './room.ts'

// 持久化结构版本：房间字段或表结构变化时递增
export const PERSIST_SCHEMA_VERSION = 1
const DEFAULT_DEBOUNCE_MS = 200

interface SqliteStatement {
  all(): unknown[]
  run(...params: unknown[]): unknown
}

interface SqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
  close(): void
}

type SqliteConstructor = new (path: string) => SqliteDatabase

// node:sqlite 仅在 Node 22.5+ 可用；Node 20 运行时降级为 JSON 文件持久化
const loadSqliteConstructor = (): SqliteConstructor | null => {
  try {
    const require = createRequire(import.meta.url)
    const moduleName = `node:${'sqlite'}`
    const sqlite = require(moduleName) as { DatabaseSync?: SqliteConstructor }
    return sqlite.DatabaseSync ?? null
  } catch {
    return null
  }
}

const isValidRoom = (value: unknown): value is JunqiRoom => {
  if (!value || typeof value !== 'object') return false
  const room = value as Partial<JunqiRoom>
  return Array.isArray(room.seats) && room.seats.length === 4 && typeof room.id === 'string'
}

export interface PersistedState {
  schemaVersion: number
  rulesVersion: number
  rooms: JunqiRoom[]
  ratings: Record<string, number>
}

interface MetaRow {
  key: string
  value: string
}

interface RoomRow {
  id: string
  data: string
}

interface RatingRow {
  token: string
  score: number
}

// 时间线体积较大，恢复时由操作序列重建，不写入数据库
export const serializeRoom = (room: JunqiRoom): JunqiRoom => ({
  ...room,
  seats: room.seats.map((slot) => (slot ? { ...slot, connected: false } : null)),
  spectators: [],
  timeline: [],
  pendingTokenRotation: false,
  deadline: null,
  drawDeadline: null,
  turnRemainingMs: null,
})

const safeRatings = (ratings: Record<string, number>): Record<string, number> => {
  const result: Record<string, number> = {}
  Object.entries(ratings).forEach(([token, score]) => {
    if (!token || token === '__proto__' || token === 'constructor' || token === 'prototype') return
    if (typeof score !== 'number' || !Number.isFinite(score)) return
    result[token] = Math.trunc(score)
  })
  return result
}

export class Persistence {
  private readonly dbPath: string
  private readonly jsonPath: string
  private readonly debounceMs: number
  private db: SqliteDatabase | null = null
  private jsonMode = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private provider: (() => PersistedState) | null = null
  private closed = false
  private warned = false

  constructor(dir: string, debounceMs = DEFAULT_DEBOUNCE_MS) {
    this.dbPath = resolve(dir, 'junqi.sqlite')
    this.jsonPath = resolve(dir, 'junqi.json')
    this.debounceMs = debounceMs
    this.open()
  }

  private warnOnce(message: string) {
    if (this.warned) return
    this.warned = true
    console.warn(message)
  }

  private open() {
    try {
      mkdirSync(dirname(this.dbPath), { recursive: true })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.warnOnce(`[junqi] 创建持久化目录失败，联机持久化已禁用：${reason}`)
      return
    }
    const DatabaseSync = loadSqliteConstructor()
    if (!DatabaseSync) {
      this.jsonMode = true
      return
    }
    try {
      const db = new DatabaseSync(this.dbPath)
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        CREATE TABLE IF NOT EXISTS meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS rooms (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ratings (
          token TEXT PRIMARY KEY,
          score INTEGER NOT NULL
        );
      `)
      this.db = db
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.warnOnce(`[junqi] SQLite 初始化失败，降级为 JSON 持久化：${reason}`)
      this.jsonMode = true
    }
  }

  private loadJson(): PersistedState | null {
    try {
      const raw = readFileSync(this.jsonPath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedState> | null
      if (!parsed || typeof parsed !== 'object') return null
      const schemaVersion = Number(parsed.schemaVersion ?? 0)
      if (schemaVersion !== PERSIST_SCHEMA_VERSION) {
        this.warnOnce(
          `[junqi] 持久化结构版本 ${schemaVersion} 与当前 ${PERSIST_SCHEMA_VERSION} 不一致，已跳过旧数据`,
        )
        return null
      }
      const rooms = Array.isArray(parsed.rooms) ? parsed.rooms.filter(isValidRoom) : []
      const ratings =
        parsed.ratings && typeof parsed.ratings === 'object' ? safeRatings(parsed.ratings) : {}
      return {
        schemaVersion,
        rulesVersion: Number(parsed.rulesVersion ?? 0),
        rooms,
        ratings,
      }
    } catch {
      return null
    }
  }

  load(): PersistedState | null {
    if (this.jsonMode) return this.loadJson()
    if (!this.db) return null
    try {
      const metaRows = this.db.prepare('SELECT key, value FROM meta').all() as unknown as MetaRow[]
      if (metaRows.length === 0) return null
      const meta = new Map<string, string>()
      metaRows.forEach((row) => meta.set(row.key, row.value))
      const schemaVersion = Number(meta.get('schema_version') ?? 0)
      if (schemaVersion !== PERSIST_SCHEMA_VERSION) {
        this.warnOnce(
          `[junqi] 持久化结构版本 ${schemaVersion} 与当前 ${PERSIST_SCHEMA_VERSION} 不一致，已跳过旧数据`,
        )
        return null
      }

      const rooms: JunqiRoom[] = []
      const roomRows = this.db
        .prepare('SELECT id, data FROM rooms')
        .all() as unknown as RoomRow[]
      roomRows.forEach((row) => {
        try {
          const parsed: unknown = JSON.parse(row.data)
          if (isValidRoom(parsed)) {
            rooms.push(parsed)
          }
        } catch {
          // 单个房间数据损坏时跳过，不影响其他房间
        }
      })

      const ratings: Record<string, number> = {}
      const ratingRows = this.db
        .prepare('SELECT token, score FROM ratings')
        .all() as unknown as RatingRow[]
      ratingRows.forEach((row) => {
        if (typeof row.token === 'string' && typeof row.score === 'number') {
          ratings[row.token] = row.score
        }
      })

      return {
        schemaVersion,
        rulesVersion: Number(meta.get('rules_version') ?? 0),
        rooms,
        ratings,
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.warnOnce(`[junqi] 读取 SQLite 数据失败：${reason}`)
      return null
    }
  }

  private writeJson(state: PersistedState) {
    const payload = JSON.stringify({
      schemaVersion: state.schemaVersion,
      rulesVersion: state.rulesVersion,
      rooms: state.rooms.map(serializeRoom),
      ratings: safeRatings(state.ratings),
    })
    mkdirSync(dirname(this.jsonPath), { recursive: true })
    const tempPath = `${this.jsonPath}.tmp`
    writeFileSync(tempPath, payload, 'utf8')
    renameSync(tempPath, this.jsonPath)
  }

  private write(state: PersistedState) {
    if (this.jsonMode) {
      this.writeJson(state)
      return
    }
    if (!this.db) return
    const ratings = safeRatings(state.ratings)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM rooms').run()
      const insertRoom = this.db.prepare('INSERT INTO rooms (id, data) VALUES (?, ?)')
      state.rooms.forEach((room) => {
        insertRoom.run(room.id, JSON.stringify(serializeRoom(room)))
      })

      this.db.prepare('DELETE FROM ratings').run()
      const insertRating = this.db.prepare('INSERT INTO ratings (token, score) VALUES (?, ?)')
      Object.entries(ratings).forEach(([token, score]) => {
        insertRating.run(token, score)
      })

      const setMeta = this.db.prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      setMeta.run('schema_version', String(PERSIST_SCHEMA_VERSION))
      setMeta.run('rules_version', String(state.rulesVersion))
      setMeta.run('saved_at', String(Date.now()))
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // 防抖保存：走子、聊天等高频操作合并写入
  scheduleSave(provider: () => PersistedState) {
    if (this.closed) return
    this.provider = provider
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, this.debounceMs)
    this.timer.unref?.()
  }

  // 立即保存：令牌轮换、结算、进出房间、服务关闭等关键节点
  saveNow(provider: () => PersistedState) {
    this.provider = provider
    this.flush()
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.closed || !this.provider) return
    try {
      this.write(this.provider())
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.warnOnce(`[junqi] 写入持久化数据失败：${reason}`)
    }
  }

  close() {
    this.flush()
    this.closed = true
    if (this.db) {
      try {
        this.db.close()
      } catch {
        // 忽略关闭时的异常
      }
      this.db = null
    }
  }
}
