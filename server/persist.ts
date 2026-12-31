import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { JunqiRoom } from './room.ts'

// 持久化结构版本：房间字段或表结构变化时递增
export const PERSIST_SCHEMA_VERSION = 1
const DEFAULT_DEBOUNCE_MS = 200

type SqlStatement = ReturnType<DatabaseSync['prepare']>

interface Statements {
  selectMeta: SqlStatement
  selectRooms: SqlStatement
  selectRatings: SqlStatement
  upsertRoom: SqlStatement
  deleteRoom: SqlStatement
  upsertRating: SqlStatement
  deleteRating: SqlStatement
  setMeta: SqlStatement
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

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// 读取层做浅结构校验：残缺行直接跳过，避免把非法结构带到恢复阶段。
const isValidPersistedRoom = (parsed: unknown): parsed is JunqiRoom => {
  if (!isPlainRecord(parsed)) return false
  if (typeof parsed.id !== 'string' || !parsed.id) return false
  if (!Array.isArray(parsed.seats) || parsed.seats.length !== 4) return false
  for (const slot of parsed.seats) {
    if (slot === null) continue
    if (!isPlainRecord(slot) || typeof slot.token !== 'string' || typeof slot.name !== 'string') {
      return false
    }
  }
  return (
    parsed.status === 'setup' || parsed.status === 'play' || parsed.status === 'end'
  )
}

export class Persistence {
  private readonly dbPath: string
  private readonly debounceMs: number
  private db: DatabaseSync | null = null
  private statements: Statements | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private provider: (() => PersistedState) | null = null
  private closed = false
  private warned = false
  private snapshotReady = false
  private savedMeta = new Map<string, string>()
  private savedRooms = new Map<string, string>()
  private savedRatings = new Map<string, number>()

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
    let db: DatabaseSync | null = null
    try {
      mkdirSync(dirname(this.dbPath), { recursive: true })
      db = new DatabaseSync(this.dbPath)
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
      const statements: Statements = {
        selectMeta: db.prepare('SELECT key, value FROM meta'),
        selectRooms: db.prepare('SELECT id, data FROM rooms'),
        selectRatings: db.prepare('SELECT token, score FROM ratings'),
        upsertRoom: db.prepare(
          'INSERT INTO rooms (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data',
        ),
        deleteRoom: db.prepare('DELETE FROM rooms WHERE id = ?'),
        upsertRating: db.prepare(
          'INSERT INTO ratings (token, score) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET score = excluded.score',
        ),
        deleteRating: db.prepare('DELETE FROM ratings WHERE token = ?'),
        setMeta: db.prepare(
          'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        ),
      }
      this.db = db
      this.statements = statements
    } catch (error) {
      try {
        db?.close()
      } catch {
        // 忽略初始化失败后的二次关闭异常
      }
      const reason = error instanceof Error ? error.message : String(error)
      this.warnOnce(`[junqi] SQLite 初始化失败，联机持久化已禁用：${reason}`)
      this.db = null
      this.statements = null
    }
  }

  // 读取一次数据库快照作为脏数据比较基线；写事务成功后才推进该基线。
  private primeSnapshot() {
    if (this.snapshotReady || !this.db || !this.statements) return
    const metaRows = this.statements.selectMeta.all() as unknown as MetaRow[]
    const roomRows = this.statements.selectRooms.all() as unknown as RoomRow[]
    const ratingRows = this.statements.selectRatings.all() as unknown as RatingRow[]
    this.savedMeta = new Map(metaRows.map((row) => [row.key, row.value]))
    this.savedRooms = new Map(roomRows.map((row) => [row.id, row.data]))
    this.savedRatings = new Map(
      ratingRows
        .filter((row) => typeof row.token === 'string' && typeof row.score === 'number')
        .map((row) => [row.token, row.score]),
    )
    this.snapshotReady = true
  }

  load(): PersistedState | null {
    if (!this.db) return null
    try {
      this.primeSnapshot()
      if (this.savedMeta.size === 0) return null
      const schemaVersion = Number(this.savedMeta.get('schema_version') ?? 0)
      if (schemaVersion !== PERSIST_SCHEMA_VERSION) {
        this.warnOnce(
          `[junqi] 持久化结构版本 ${schemaVersion} 与当前 ${PERSIST_SCHEMA_VERSION} 不一致，已跳过旧数据`,
        )
        return null
      }

      const rooms: JunqiRoom[] = []
      this.savedRooms.forEach((data) => {
        try {
          const parsed = JSON.parse(data) as JunqiRoom
          if (isValidPersistedRoom(parsed)) {
            rooms.push(parsed)
          }
        } catch {
          // 单个房间数据损坏时跳过，不影响其他房间
        }
      })

      const ratings: Record<string, number> = {}
      this.savedRatings.forEach((score, token) => {
        ratings[token] = score
      })
      return {
        schemaVersion,
        rulesVersion: Number(this.savedMeta.get('rules_version') ?? 0),
        rooms,
        ratings,
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.warnOnce(`[junqi] 读取 SQLite 数据失败：${reason}`)
      return null
    }
  }

  private write(state: PersistedState): boolean {
    if (!this.db || !this.statements) return true
    this.primeSnapshot()
    const currentRooms = new Map<string, string>()
    state.rooms.forEach((room) => {
      currentRooms.set(room.id, JSON.stringify(serializeRoom(room)))
    })
    const currentRatings = new Map<string, number>(Object.entries(safeRatings(state.ratings)))

    const roomUpserts = [...currentRooms].filter(
      ([id, data]) => this.savedRooms.get(id) !== data,
    )
    const roomDeletes = [...this.savedRooms.keys()].filter((id) => !currentRooms.has(id))
    const ratingUpserts = [...currentRatings].filter(
      ([token, score]) => this.savedRatings.get(token) !== score,
    )
    const ratingDeletes = [...this.savedRatings.keys()].filter(
      (token) => !currentRatings.has(token),
    )
    const schemaChanged = this.savedMeta.get('schema_version') !== String(PERSIST_SCHEMA_VERSION)
    const rulesChanged = this.savedMeta.get('rules_version') !== String(state.rulesVersion)
    if (
      roomUpserts.length === 0 &&
      roomDeletes.length === 0 &&
      ratingUpserts.length === 0 &&
      ratingDeletes.length === 0 &&
      !schemaChanged &&
      !rulesChanged
    ) {
      return true
    }

    const savedAt = String(Date.now())
    this.db.exec('BEGIN IMMEDIATE')
    try {
      roomDeletes.forEach((id) => this.statements!.deleteRoom.run(id))
      roomUpserts.forEach(([id, data]) => this.statements!.upsertRoom.run(id, data))
      ratingDeletes.forEach((token) => this.statements!.deleteRating.run(token))
      ratingUpserts.forEach(([token, score]) => this.statements!.upsertRating.run(token, score))
      this.statements.setMeta.run('schema_version', String(PERSIST_SCHEMA_VERSION))
      this.statements.setMeta.run('rules_version', String(state.rulesVersion))
      this.statements.setMeta.run('saved_at', savedAt)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }

    // 只有 COMMIT 成功才推进基线；失败时下一次 flush 会重试全部未保存变更。
    this.savedRooms = currentRooms
    this.savedRatings = currentRatings
    this.savedMeta.set('schema_version', String(PERSIST_SCHEMA_VERSION))
    this.savedMeta.set('rules_version', String(state.rulesVersion))
    this.savedMeta.set('saved_at', savedAt)
    return true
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

  // 立即保存：令牌轮换、结算、进出房间、服务关闭等关键节点；返回是否落盘成功
  saveNow(provider: () => PersistedState): boolean {
    this.provider = provider
    return this.flush()
  }

  flush(): boolean {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.closed || !this.provider) return true
    try {
      this.write(this.provider())
      return true
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.warnOnce(`[junqi] 写入 SQLite 失败：${reason}`)
      return false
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
      this.statements = null
    }
  }
}
