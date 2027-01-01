// 跨模块共享的文本截断、输入清洗与时间戳校验工具。
// 所有截断统一按 Unicode 码点（必要时按字素）进行，避免在 emoji 代理对中间切断产生孤立代理项。

export const MAX_COMMENT_LENGTH = 200
export const MAX_PLAYER_NAME_LENGTH = 8
export const MAX_REPLAY_NAME_LENGTH = 24
export const MAX_LAYOUT_NAME_LENGTH = 20
export const MAX_EVENT_TEXT_LENGTH = 200
export const MAX_PLAYER_NAMES = 4

// 时间戳合理区间：0 到当前时间往后 365 天，超出视为非法（避免 1e308 之类产生 NaN/Invalid Date）
const MAX_TIMESTAMP_FUTURE_MS = 365 * 24 * 60 * 60 * 1000

const segmenter: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter()
    : null

/** 按码点截断字符串，保证不切断代理对；返回值不带多余空白裁剪。 */
export const truncateByCodePoint = (text: string, max: number): string =>
  Array.from(text).slice(0, Math.max(0, max)).join('')

/** 按字素（视觉字符）截断；环境不支持 Intl.Segmenter 时回退到码点截断。 */
export const truncateGrapheme = (text: string, max: number): string => {
  if (max <= 0) return ''
  if (!segmenter) return truncateByCodePoint(text, max)
  const segments = segmenter.segment(text)
  const result: string[] = []
  let count = 0
  for (const segment of segments) {
    if (count >= max) break
    result.push(segment.segment)
    count += 1
  }
  return result.join('')
}

/** 按字素（视觉字符）计数，与 truncateGrapheme 同口径；环境不支持 Intl.Segmenter 时回退到码点计数。 */
export const graphemeLength = (text: string): number => {
  if (!segmenter) return Array.from(text).length
  return Array.from(segmenter.segment(text)).length
}

// Unicode 扩展字素没有固定码元上界（组合符可无限叠加），不能用码元数反推字素上限。
// 这里只提供一个远高于正常输入长度的防滥用码元上限，避免极端粘贴拖垮输入处理；
// 真正的字素数量始终由受控输入的 truncateGrapheme 归一化。
export const MAX_INPUT_UTF16_UNITS = 32768

/** 受控字素输入框的防滥用 maxLength 码元上限；字素截断以 truncateGrapheme 为唯一口径。 */
export const maxLengthForGraphemes = (maxGraphemes: number): number =>
  maxGraphemes > 0 ? MAX_INPUT_UTF16_UNITS : 0

/** 裁剪并按码点截断为普通昵称 / 名称，空白结果回退 fallback。 */
export const normalizeDisplayName = (
  value: unknown,
  max: number,
  fallback: string,
): string => {
  const text = typeof value === 'string' ? value.trim() : ''
  const trimmed = truncateGrapheme(text, max)
  return trimmed || fallback
}

/** 房间码清洗：仅保留 A-Z0-9，转大写，最多 4 位，避免非 ASCII 字符进入加入房间请求。 */
export const cleanRoomCode = (code: string): string =>
  code
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4)

/** 校验时间戳是否落在合理区间；非法时返回 null。 */
export const isValidTimestamp = (value: unknown, now = Date.now()): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= now + MAX_TIMESTAMP_FUTURE_MS

/** 合法时间戳返回原值（取整），非法返回 null。 */
export const normalizeTimestamp = (value: unknown, now = Date.now()): number | null => {
  if (!isValidTimestamp(value, now)) return null
  return Math.round(value)
}

/** 把未知输入清洗为最多 4 个、按码点截断的玩家名数组。 */
export const normalizePlayerNames = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((name): name is string => typeof name === 'string')
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => truncateGrapheme(name, MAX_PLAYER_NAME_LENGTH))
    .slice(0, MAX_PLAYER_NAMES)
}
