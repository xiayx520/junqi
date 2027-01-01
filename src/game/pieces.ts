import type { PieceType, Seat } from './types'

export interface PieceDef {
  type: PieceType
  name: string
  oneChar: string
  rank: number
  count: number
}

export const PIECE_DEFS: Record<PieceType, PieceDef> = {
  flag: { type: 'flag', name: '军旗', oneChar: '旗', rank: 0, count: 1 },
  commander: { type: 'commander', name: '司令', oneChar: '司', rank: 9, count: 1 },
  armyCommander: { type: 'armyCommander', name: '军长', oneChar: '军', rank: 8, count: 1 },
  divisionCommander: {
    type: 'divisionCommander',
    name: '师长',
    oneChar: '师',
    rank: 7,
    count: 2,
  },
  brigadeCommander: {
    type: 'brigadeCommander',
    name: '旅长',
    oneChar: '旅',
    rank: 6,
    count: 2,
  },
  regimentCommander: {
    type: 'regimentCommander',
    name: '团长',
    oneChar: '团',
    rank: 5,
    count: 2,
  },
  battalionCommander: {
    type: 'battalionCommander',
    name: '营长',
    oneChar: '营',
    rank: 4,
    count: 2,
  },
  companyCommander: {
    type: 'companyCommander',
    name: '连长',
    oneChar: '连',
    rank: 3,
    count: 3,
  },
  platoonCommander: {
    type: 'platoonCommander',
    name: '排长',
    oneChar: '排',
    rank: 2,
    count: 3,
  },
  engineer: { type: 'engineer', name: '工兵', oneChar: '工', rank: 1, count: 3 },
  mine: { type: 'mine', name: '地雷', oneChar: '雷', rank: 0, count: 3 },
  bomb: { type: 'bomb', name: '炸弹', oneChar: '炸', rank: 0, count: 2 },
  // 裁剪占位棋种：不计入 PIECE_ORDER / 棋子总数，避免与真实棋种重合泄露信息
  hidden: { type: 'hidden', name: '暗子', oneChar: '暗', rank: 0, count: 0 },
}

export const PIECE_ORDER: PieceType[] = [
  'flag',
  'commander',
  'armyCommander',
  'divisionCommander',
  'brigadeCommander',
  'regimentCommander',
  'battalionCommander',
  'companyCommander',
  'platoonCommander',
  'engineer',
  'mine',
  'bomb',
]

export const ALL_PIECES: PieceType[] = PIECE_ORDER.flatMap((type) =>
  Array.from({ length: PIECE_DEFS[type].count }, () => type),
)

// 真实棋子白名单：不包含仅用于信息裁剪的 hidden 占位棋种，所有持久化 / 导入 / 恢复校验统一使用
export const REAL_PIECE_TYPE_SET: ReadonlySet<string> = new Set(PIECE_ORDER)

export const isRealPieceType = (value: unknown): value is PieceType =>
  typeof value === 'string' && REAL_PIECE_TYPE_SET.has(value)

export const SEAT_NAMES = ['下方', '右方', '上方', '左方'] as const

export const SEAT_COLORS: Record<Seat, string> = {
  0: 'green',
  1: 'blue',
  2: 'orange',
  3: 'purple',
}

export const teamOf = (seat: Seat): 0 | 1 => (seat % 2 === 0 ? 0 : 1)
export const partnerOf = (seat: Seat): Seat => ((seat + 2) % 4) as Seat

export const isRedPiece = (type: PieceType) => type !== 'mine'
