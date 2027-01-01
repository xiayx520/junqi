import { nodesById } from '../src/game/board.ts'
import { PIECE_DEFS } from '../src/game/pieces.ts'
import type { Layout, Seat, VisibilityMode } from '../src/game/types.ts'
import { graphemeLength, MAX_COMMENT_LENGTH, MAX_INPUT_UTF16_UNITS, MAX_PLAYER_NAME_LENGTH } from '../src/lib/text.ts'
import type { ClientMessage } from '../src/net/protocol.ts'

type MessageObject = Record<string, unknown>

const isObject = (value: unknown): value is MessageObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isString = (value: unknown, maxLength: number, allowEmpty = true): value is string =>
  typeof value === 'string' &&
  value.length <= maxLength &&
  (allowEmpty || value.trim().length > 0)

// 与客户端受控输入共用同一防滥用码元上限，字素数量仍是唯一长度口径：
// 客户端允许的组合序列不会被服务端按码元误拒，同时仍拒绝无限长的异常载荷。
const isGraphemeString = (
  value: unknown,
  maxGraphemes: number,
  allowEmpty = true,
): value is string =>
  typeof value === 'string' &&
  value.length <= MAX_INPUT_UTF16_UNITS &&
  graphemeLength(value) <= maxGraphemes &&
  (allowEmpty || value.trim().length > 0)

const isInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value)

const isSeat = (value: unknown): value is Seat =>
  value === 0 || value === 1 || value === 2 || value === 3

const isVisibility = (value: unknown): value is VisibilityMode =>
  value === 'open' || value === 'partner' || value === 'dark'

const isLayout = (value: unknown): value is Layout => {
  if (!isObject(value)) return false
  const entries = Object.entries(value)
  if (entries.length > 25) return false
  return entries.every(
    ([nodeId, pieceType]) =>
      Object.hasOwn(nodesById, nodeId) &&
      typeof pieceType === 'string' &&
      Object.hasOwn(PIECE_DEFS, pieceType),
  )
}

const attachActionId = (
  value: MessageObject,
  message: ClientMessage | null,
): ClientMessage | null => {
  if (!message) return null
  if (value.actionId === undefined) return message
  if (!isString(value.actionId, 64, false)) return null
  return { ...message, actionId: value.actionId }
}

// JSON.parse 的结果不能直接当作 ClientMessage；逐字段校验并重建消息，避免把多余字段传入业务层。
export const parseClientMessage = (raw: string): ClientMessage | null => {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObject(value) || typeof value.type !== 'string') return null
  return attachActionId(value, parseMessageObject(value))
}

const parseMessageObject = (value: MessageObject): ClientMessage | null => {
  switch (value.type) {
    case 'create':
      if (
        !isGraphemeString(value.name, MAX_PLAYER_NAME_LENGTH) ||
        !isVisibility(value.visibility) ||
        !isString(value.token, 64) ||
        !isInteger(value.version)
      ) {
        return null
      }
      return {
        type: 'create',
        name: value.name,
        visibility: value.visibility,
        token: value.token,
        version: value.version,
      }
    case 'join':
      if (
        !isString(value.roomId, 16, false) ||
        !isGraphemeString(value.name, MAX_PLAYER_NAME_LENGTH) ||
        !isString(value.token, 64, false) ||
        !isInteger(value.version) ||
        (value.spectate !== undefined && typeof value.spectate !== 'boolean')
      ) {
        return null
      }
      return {
        type: 'join',
        roomId: value.roomId,
        name: value.name,
        token: value.token,
        version: value.version,
        spectate: value.spectate as boolean | undefined,
      }
    case 'chat':
      return isGraphemeString(value.text, MAX_COMMENT_LENGTH)
        ? { type: 'chat', text: value.text }
        : null
    case 'rename':
      return isGraphemeString(value.name, MAX_PLAYER_NAME_LENGTH)
        ? { type: 'rename', name: value.name }
        : null
    case 'swap-request':
      return isSeat(value.targetSeat) ? { type: 'swap-request', targetSeat: value.targetSeat } : null
    case 'swap-response':
      return typeof value.accept === 'boolean'
        ? { type: 'swap-response', accept: value.accept }
        : null
    case 'layout':
      return isLayout(value.layout) ? { type: 'layout', layout: value.layout } : null
    case 'move':
      return isString(value.from, 64, false) && isString(value.to, 64, false)
        ? { type: 'move', from: value.from, to: value.to }
        : null
    case 'draw-vote':
      return typeof value.agree === 'boolean' ? { type: 'draw-vote', agree: value.agree } : null
    case 'replay-status':
      return typeof value.active === 'boolean'
        ? { type: 'replay-status', active: value.active }
        : null
    case 'takeover':
      return isSeat(value.seat) && typeof value.enabled === 'boolean'
        ? { type: 'takeover', seat: value.seat, enabled: value.enabled }
        : null
    case 'leave':
    case 'rooms':
    case 'cancel-layout':
    case 'pass':
    case 'surrender':
    case 'draw':
    case 'restart':
      return { type: value.type }
    default:
      return null
  }
}
