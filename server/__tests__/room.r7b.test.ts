import { describe, expect, it } from 'vitest'
import {
  buildSnapshot,
  createRoom,
  joinRoom,
  joinSpectator,
  normalizeRestoredRoom,
  sendChat,
  type JunqiRoom,
} from '../room'

const ownerToken = 'tok-r7b'

describe('R7B 恢复层嵌套字段与聊天序号安全契约', () => {
  it('R7B-03 清洗 logs / matchParticipants / scores 后再进入快照', () => {
    const logsRoom = createRoom('R7B-LOGS', ownerToken, '甲', 'open')
    logsRoom.logs = [null, 42, { text: 'bad' }, '有效日志'] as unknown as string[]
    expect(normalizeRestoredRoom(logsRoom)).toBe(true)
    const logsSnapshot = buildSnapshot(logsRoom, 0, ownerToken)
    expect(logsSnapshot.logs.every((line) => typeof line === 'string')).toBe(true)
    expect(logsSnapshot.logs).toContain('有效日志')

    const participantsRoom = createRoom('R7B-PART', ownerToken, '甲', 'open')
    participantsRoom.matchParticipants = [
      { seat: 0, name: '  甲  ', extra: 'leak' },
    ] as unknown as JunqiRoom['matchParticipants']
    expect(normalizeRestoredRoom(participantsRoom)).toBe(true)
    expect(buildSnapshot(participantsRoom, 0, ownerToken).matchParticipants).toEqual([
      { seat: 0, name: '甲' },
    ])

    const scoresRoom = createRoom('R7B-SCORE', ownerToken, '甲', 'open')
    scoresRoom.scores = { 0: 'bad', 1: null, 2: {}, 3: 3 } as unknown as JunqiRoom['scores']
    expect(normalizeRestoredRoom(scoresRoom)).toBe(true)
    const scoresSnapshot = buildSnapshot(scoresRoom, 0, ownerToken)
    expect(scoresSnapshot.scores).not.toBeNull()
    expect(Object.values(scoresSnapshot.scores ?? {}).every((value) => typeof value === 'number')).toBe(
      true,
    )
  })

  it('R7B-04 超安全整数的 chatSeq / chat.id 不产生重复聊天 id', () => {
    const seqRoom = createRoom('R7B-CHAT1', ownerToken, '甲', 'open')
    seqRoom.chatSeq = 1e300
    expect(normalizeRestoredRoom(seqRoom)).toBe(true)
    expect(sendChat(seqRoom, ownerToken, '第一条')).toBeNull()
    expect(sendChat(seqRoom, ownerToken, '第二条')).toBeNull()
    const ids = seqRoom.chat.map((message) => message.id)
    expect(new Set(ids).size).toBe(2)
    expect(ids.every((id) => Number.isSafeInteger(id))).toBe(true)

    const entryRoom = createRoom('R7B-CHAT2', ownerToken, '甲', 'open')
    entryRoom.chat = [
      { id: 1e300, seat: null, name: '甲', text: '坏序号', time: 1 },
    ] as unknown as JunqiRoom['chat']
    expect(normalizeRestoredRoom(entryRoom)).toBe(true)
    const snapshot = buildSnapshot(entryRoom, 0, ownerToken)
    expect(snapshot.chat.every((message) => Number.isSafeInteger(message.id))).toBe(true)
  })

  it('R7B-01 同令牌已入座时旁观重连保持旁观身份且不改动座位', () => {
    const room = createRoom('R7B-SPEC', ownerToken, '房主', 'open')
    expect(joinSpectator(room, 'shared-token', '旁观').ok).toBe(true)
    expect(joinRoom(room, 'shared-token', '棋手').ok).toBe(true)
    expect(joinSpectator(room, 'shared-token', '旁观').ok).toBe(true)
    expect(room.seats[1]?.name).toBe('棋手')
    expect(room.spectators.some((slot) => slot.token === 'shared-token')).toBe(false)
  })
})
