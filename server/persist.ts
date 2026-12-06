import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { JunqiRoom } from './room.ts'

// 持久化结构版本：房间字段或表结构变化时递增
export const PERSIST_SCHEMA_VERSION = 1
const DEFAULT_DEBOUNCE_MS = 200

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
  private readonly debounceMs: number
  private db: DatabaseSync | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private provider: (() => PersistedState) | null = null
  private closed = false
  private warned = false

  constructor(dir: string, debounceMs = DEFAULT_DEBOUNCE_MS) {
    this.dbPath = resolve(dir, 'junqi.sqlite')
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
      this.warnOnce(`[junqi] SQLite 初始化失败，联机持久化已禁用：${reason}`)
      this.db = null
    }
  }

  load(): PersistedState | null {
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
          const parsed = JSON.parse(row.data) as JunqiRoom
          if (
            parsed &&
            typeof parsed.id === 'string' &&
            Array.isArray(parsed.seats) &&
            parsed.seats.length === 4
          ) {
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

  private write(state: PersistedState) {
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
      this.warnOnce(`[junqi] 写入 SQLite 失败：${reason}`)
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
