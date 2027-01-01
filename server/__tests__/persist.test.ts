import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { getAllLegalMoves } from '../../src/game/moves'
import { createRandomLayouts } from '../../src/game/setup'
import type { Seat } from '../../src/game/types'
import { RULES_VERSION } from '../../src/net/protocol.ts'
import { PERSIST_SCHEMA_VERSION, Persistence, serializeRoom } from '../persist.ts'
import {
  createRoom,
  exportRatings,
  importRatings,
  joinRoom,
  normalizeRestoredRoom,
  rotateSeatToken,
  roomMove,
  sendChat,
  submitLayout,
} from '../room.ts'

const TOKENS = ['p0', 'p1', 'p2', 'p3']
const NAMES = ['甲', '乙', '丙', '丁']
const tempDirs: string[] = []
const stores: Persistence[] = []

const makeDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'junqi-persist-'))
  tempDirs.push(dir)
  return dir
}

const openStore = (dir: string, debounceMs = 0) => {
  const store = new Persistence(dir, debounceMs)
  stores.push(store)
  return store
}

const createPlayRoom = () => {
  const room = createRoom('PERS', TOKENS[0], NAMES[0], 'dark')
  for (let seat = 1; seat < 4; seat += 1) {
    expect(joinRoom(room, TOKENS[seat], NAMES[seat]).ok).toBe(true)
  }
  const layouts = createRandomLayouts()
  for (let seat = 0; seat < 4; seat += 1) {
    expect(submitLayout(room, TOKENS[seat], layouts[seat as Seat])).toBeNull()
  }
  expect(room.status).toBe('play')
  return room
}

afterEach(() => {
  stores.splice(0).forEach((store) => store.close())
  tempDirs.splice(0).forEach((dir) => {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Windows 下数据库关闭后文件可能短暂被占用，忽略清理失败
    }
  })
})

describe('SQLite 联机持久化', () => {
  it('保存并恢复联机房间与积分', () => {
    const dir = makeDir()
    const room = createPlayRoom()
    const move = getAllLegalMoves(room.game!, 0)[0]
    expect(roomMove(room, TOKENS[0], move.from, move.to)).toBeNull()

    const store = openStore(dir)
    store.saveNow(() => ({
      schemaVersion: PERSIST_SCHEMA_VERSION,
      rulesVersion: RULES_VERSION,
      rooms: [room],
      ratings: { [TOKENS[0]]: 9 },
    }))

    const reopened = openStore(dir)
    const loaded = reopened.load()
    expect(loaded?.schemaVersion).toBe(PERSIST_SCHEMA_VERSION)
    expect(loaded?.rulesVersion).toBe(RULES_VERSION)
    expect(loaded?.rooms).toHaveLength(1)
    expect(loaded?.ratings[TOKENS[0]]).toBe(9)

    const restored = loaded!.rooms[0]
    expect(restored.status).toBe('play')
    expect(restored.game?.moveCount).toBe(1)
    expect(restored.timeline).toEqual([])
    expect(restored.seats[0]?.connected).toBe(false)
    expect(normalizeRestoredRoom(restored)).toBe(true)
    expect(restored.timeline).toHaveLength(2)
    expect(restored.timeline[0]?.moveCount).toBe(0)
    expect(restored.timeline[1]?.moveCount).toBe(1)
    expect(restored.game?.moveCount).toBe(1)
  })

  it('令牌轮换时积分延续到新令牌', () => {
    importRatings({ old: 6 })
    const room = createRoom('ROTATE', 'old', '甲', 'dark')
    expect(room.seats[0]?.score).toBe(6)
    const next = rotateSeatToken(room, 0)
    const ratings = exportRatings()
    expect(ratings[next]).toBe(6)
    expect(ratings.old).toBeUndefined()
  })

  it('房间快照不写入时间线与在线状态', () => {
    const room = createPlayRoom()
    room.seats[0]!.connected = true
    room.timeline = [room.game!]
    const snapshot = serializeRoom(room)
    expect(snapshot.timeline).toEqual([])
    expect(snapshot.seats[0]?.connected).toBe(false)
    expect(snapshot.spectators).toEqual([])
    expect(snapshot.deadline).toBeNull()
  })

  it('只更新发生变化的房间，不重写其他房间', () => {
    const dir = makeDir()
    const roomA = createRoom('AAAA', TOKENS[0], NAMES[0], 'dark')
    const roomB = createRoom('BBBB', TOKENS[1], NAMES[1], 'dark')
    const store = openStore(dir)
    const state = () => ({
      schemaVersion: PERSIST_SCHEMA_VERSION,
      rulesVersion: RULES_VERSION,
      rooms: [roomA, roomB],
      ratings: {},
    })
    store.saveNow(state)
    const db = new DatabaseSync(join(dir, 'junqi.sqlite'))
    db.exec(`
      CREATE TRIGGER prevent_b_delete BEFORE DELETE ON rooms
      WHEN OLD.id = 'BBBB' BEGIN SELECT RAISE(ABORT, 'room B must not be rewritten'); END;
    `)
    sendChat(roomA, TOKENS[0], '只更新 A')
    store.saveNow(state)
    db.exec('DROP TRIGGER prevent_b_delete')
    db.close()

    const reopened = openStore(dir)
    const loaded = reopened.load()
    expect(loaded?.rooms.find((room) => room.id === 'AAAA')?.chat.at(-1)?.text).toBe('只更新 A')
    expect(loaded?.rooms.some((room) => room.id === 'BBBB')).toBe(true)
  })

  it('房间删除只移除对应行', () => {
    const dir = makeDir()
    const roomA = createRoom('AAAA', TOKENS[0], NAMES[0], 'dark')
    const roomB = createRoom('BBBB', TOKENS[1], NAMES[1], 'dark')
    const store = openStore(dir)
    store.saveNow(() => ({
      schemaVersion: PERSIST_SCHEMA_VERSION,
      rulesVersion: RULES_VERSION,
      rooms: [roomA, roomB],
      ratings: {},
    }))
    store.saveNow(() => ({
      schemaVersion: PERSIST_SCHEMA_VERSION,
      rulesVersion: RULES_VERSION,
      rooms: [roomA],
      ratings: {},
    }))
    const loaded = openStore(dir).load()
    expect(loaded?.rooms.map((room) => room.id)).toEqual(['AAAA'])
  })

  it('残缺房间行在读取层被跳过，不影响其他房间恢复（SRV-05）', () => {
    const dir = makeDir()
    const room = createPlayRoom()
    const store = openStore(dir)
    store.saveNow(() => ({
      schemaVersion: PERSIST_SCHEMA_VERSION,
      rulesVersion: RULES_VERSION,
      rooms: [room],
      ratings: {},
    }))
    const db = new DatabaseSync(join(dir, 'junqi.sqlite'))
    db.prepare('INSERT INTO rooms (id, data) VALUES (?, ?)').run(
      'BAD1',
      JSON.stringify({ id: 'BAD1', status: 'play', seats: [null] }),
    )
    db.close()
    const reopened = openStore(dir)
    const loaded = reopened.load()
    expect(loaded?.rooms.map((item) => item.id)).toEqual(['PERS'])
  })

  it('flush 落盘失败返回 false，解除故障后重试成功（SRV-12）', () => {
    const dir = makeDir()
    const room = createRoom('FFFF', TOKENS[0], NAMES[0], 'dark')
    const store = openStore(dir)
    const provider = () => ({
      schemaVersion: PERSIST_SCHEMA_VERSION,
      rulesVersion: RULES_VERSION,
      rooms: [room],
      ratings: {},
    })
    expect(store.saveNow(provider)).toBe(true)
    const db = new DatabaseSync(join(dir, 'junqi.sqlite'))
    db.exec(`
      CREATE TRIGGER fail_update BEFORE UPDATE ON rooms
      WHEN OLD.id = 'FFFF' BEGIN SELECT RAISE(ABORT, 'locked'); END;
    `)
    sendChat(room, TOKENS[0], '写入失败')
    expect(store.saveNow(provider)).toBe(false)
    db.exec('DROP TRIGGER fail_update')
    db.close()
    expect(store.saveNow(provider)).toBe(true)
  })

  it('数据库路径不可打开时 saveNow 返回 false，正常路径仍返回 true（R3B-05）', () => {
    const dir = makeDir()
    // 把 junqi.sqlite 占成目录使 SQLite 初始化失败、持久化降级禁用
    mkdirSync(join(dir, 'junqi.sqlite'))
    const failing = openStore(dir, 0)
    const provider = () => ({
      schemaVersion: PERSIST_SCHEMA_VERSION,
      rulesVersion: RULES_VERSION,
      rooms: [],
      ratings: {},
    })
    expect(failing.saveNow(provider)).toBe(false)
    expect(failing.flush()).toBe(false)
    failing.close()
    // 主动 close 后 flush 维持既有成功语义，不误报失败
    expect(failing.flush()).toBe(true)

    const okDir = makeDir()
    const healthy = openStore(okDir, 0)
    expect(healthy.saveNow(provider)).toBe(true)
  })

  it('事务失败后保留脏快照，下次 flush 自动重试', () => {
    const dir = makeDir()
    const room = createRoom('AAAA', TOKENS[0], NAMES[0], 'dark')
    const store = openStore(dir)
    const provider = () => ({
      schemaVersion: PERSIST_SCHEMA_VERSION,
      rulesVersion: RULES_VERSION,
      rooms: [room],
      ratings: {},
    })
    store.saveNow(provider)
    const db = new DatabaseSync(join(dir, 'junqi.sqlite'))
    db.exec(`
      CREATE TRIGGER fail_a_update BEFORE UPDATE ON rooms
      WHEN OLD.id = 'AAAA' BEGIN SELECT RAISE(ABORT, 'forced failure'); END;
    `)
    sendChat(room, TOKENS[0], '故障后必须恢复')
    store.saveNow(provider)
    db.exec('DROP TRIGGER fail_a_update')
    db.close()
    store.flush()

    const loaded = openStore(dir).load()
    expect(loaded?.rooms[0]?.chat.at(-1)?.text).toBe('故障后必须恢复')
  })
})
