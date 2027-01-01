import { describe, expect, it } from 'vitest'
import { createRandomLayout } from '../../src/game/setup'
import { RULES_VERSION } from '../../src/net/protocol'
import { parseClientMessage } from '../messageValidation'

describe('WebSocket 客户端消息运行时校验', () => {
  it('接受合法消息并剔除未声明字段', () => {
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'create',
          name: '玩家',
          visibility: 'dark',
          token: 'token',
          version: RULES_VERSION,
          actionId: 'action-1',
          unexpected: 'discard',
        }),
      ),
    ).toEqual({
      type: 'create',
      name: '玩家',
      visibility: 'dark',
      token: 'token',
      version: RULES_VERSION,
      actionId: 'action-1',
    })
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'join',
          roomId: 'ABCD',
          name: '玩家',
          token: 'token',
          version: RULES_VERSION,
          spectate: true,
        }),
      ),
    ).toMatchObject({ type: 'join', roomId: 'ABCD', spectate: true })
  })

  it('接受合法布局和全部无附加字段的操作', () => {
    expect(
      parseClientMessage(JSON.stringify({ type: 'layout', layout: createRandomLayout(0) })),
    ).toMatchObject({ type: 'layout' })
    for (const type of ['leave', 'rooms', 'cancel-layout', 'pass', 'surrender', 'draw', 'restart']) {
      expect(parseClientMessage(JSON.stringify({ type }))).toEqual({ type })
    }
  })

  it('拒绝空令牌的加入请求（SRV-09）', () => {
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'join', roomId: 'ABCD', name: '玩家', token: '', version: RULES_VERSION }),
      ),
    ).toBeNull()
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'join', roomId: 'ABCD', name: '玩家', token: '   ', version: RULES_VERSION }),
      ),
    ).toBeNull()
  })

  it('拒绝错误 JSON、字段类型、越界值和未知消息', () => {
    const invalid = [
      '{',
      'null',
      '[]',
      '{"type":"unknown"}',
      '{"type":"move","from":{},"to":"h0-1-0"}',
      '{"type":"swap-request","targetSeat":4}',
      '{"type":"draw-vote","agree":"yes"}',
      '{"type":"takeover","seat":0,"enabled":1}',
      '{"type":"move","from":"h0-1-0","to":"h0-1-1","actionId":""}',
      '{"type":"move","from":"h0-1-0","to":"h0-1-1","actionId":{}}',
      '{"type":"create","name":"玩家","visibility":"secret","token":"t","version":9}',
      `{"type":"chat","text":"${'x'.repeat(201)}"}`,
    ]
    for (const raw of invalid) expect(parseClientMessage(raw)).toBeNull()
  })

  it('拒绝非法棋种、未知落点、hidden 占位棋种和超长布局', () => {
    expect(
      parseClientMessage(JSON.stringify({ type: 'layout', layout: { 'h0-0-0': 'king' } })),
    ).toBeNull()
    expect(
      parseClientMessage(JSON.stringify({ type: 'layout', layout: { 'h0-0-0': 'hidden' } })),
    ).toBeNull()
    expect(
      parseClientMessage(JSON.stringify({ type: 'layout', layout: { unknown: 'flag' } })),
    ).toBeNull()
    const oversized = Object.fromEntries(
      Array.from({ length: 26 }, (_, index) => [`h0-${Math.floor(index / 5)}-${index % 5}`, 'flag']),
    )
    expect(parseClientMessage(JSON.stringify({ type: 'layout', layout: oversized }))).toBeNull()
  })
})

describe('R5B-03 服务端文本按字素校验', () => {
  const family = '👨‍👩‍👧‍👦'

  it('接受按字素上限发出的组合 emoji 昵称与聊天', () => {
    const name = family.repeat(8)
    expect(parseClientMessage(JSON.stringify({ type: 'create', name, visibility: 'open', token: 't', version: RULES_VERSION }))).not.toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'join', roomId: 'ABCD', name, token: 't', version: RULES_VERSION }))).not.toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'rename', name }))).not.toBeNull()
    const chat = family.repeat(30)
    expect(parseClientMessage(JSON.stringify({ type: 'chat', text: chat }))).not.toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'chat', text: family.repeat(200) }))).not.toBeNull()
  })

  it('超字素上限或超大码元载荷仍被拒绝，非用户文本字段保持原限长', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'create', name: family.repeat(9), visibility: 'open', token: 't', version: RULES_VERSION }))).toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'rename', name: '😀'.repeat(9) }))).toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'chat', text: family.repeat(201) }))).toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'chat', text: 'x'.repeat(200 * 64 + 1) }))).toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'join', roomId: 'A'.repeat(17), name: '甲', token: 't', version: RULES_VERSION }))).toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'create', name: '甲', visibility: 'open', token: 't'.repeat(65), version: RULES_VERSION }))).toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'move', from: 'a', to: 'b', actionId: 'x'.repeat(65) }))).toBeNull()
  })
})
