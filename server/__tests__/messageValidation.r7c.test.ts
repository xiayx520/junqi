import { describe, expect, it } from 'vitest'
import {
  MAX_COMMENT_LENGTH,
  MAX_PLAYER_NAME_LENGTH,
  graphemeLength,
  maxLengthForGraphemes,
  truncateGrapheme,
} from '../../src/lib/text'
import { parseClientMessage } from '../messageValidation'

const heavyGrapheme = 'a' + '\u0301'.repeat(64)
const clientAcceptable = (value: string, limit: number) =>
  graphemeLength(value) <= limit &&
  value.length <= maxLengthForGraphemes(limit) &&
  truncateGrapheme(value, limit) === value

describe('R7C-04 客户端受控字素输入上限与服务端校验口径一致', () => {
  it('客户端允许的 8 字素昵称通过服务端 create / join / rename 校验', () => {
    const name = heavyGrapheme.repeat(MAX_PLAYER_NAME_LENGTH)
    expect(graphemeLength(name)).toBe(MAX_PLAYER_NAME_LENGTH)
    expect(name.length).toBe(MAX_PLAYER_NAME_LENGTH * 65)
    expect(clientAcceptable(name, MAX_PLAYER_NAME_LENGTH)).toBe(true)

    expect(
      parseClientMessage(
        JSON.stringify({ type: 'create', name, visibility: 'open', token: 'token', version: 1 }),
      ),
    ).not.toBeNull()
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'join', roomId: 'ABCD', name, token: 'token', version: 1 }),
      ),
    ).not.toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'rename', name }))).not.toBeNull()
  })

  it('客户端允许的 200 字素聊天通过服务端 chat 校验', () => {
    const text = heavyGrapheme.repeat(MAX_COMMENT_LENGTH)
    expect(graphemeLength(text)).toBe(MAX_COMMENT_LENGTH)
    expect(text.length).toBe(MAX_COMMENT_LENGTH * 65)
    expect(clientAcceptable(text, MAX_COMMENT_LENGTH)).toBe(true)
    expect(parseClientMessage(JSON.stringify({ type: 'chat', text }))).not.toBeNull()
  })

  it('超过字素上限或超过防滥用码元上限的载荷仍被拒绝', () => {
    const oversized = 'x'.repeat(maxLengthForGraphemes(MAX_COMMENT_LENGTH) + 1)
    expect(parseClientMessage(JSON.stringify({ type: 'chat', text: oversized }))).toBeNull()
    expect(
      parseClientMessage(JSON.stringify({ type: 'rename', name: heavyGrapheme.repeat(9) })),
    ).toBeNull()
  })
})
