import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    expect(restored.timeline).toHaveLength(1)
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
})
