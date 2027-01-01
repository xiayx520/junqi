export type Seat = 0 | 1 | 2 | 3
export type Team = 0 | 1

export type PieceType =
  | 'flag'
  | 'commander'
  | 'armyCommander'
  | 'divisionCommander'
  | 'brigadeCommander'
  | 'regimentCommander'
  | 'battalionCommander'
  | 'companyCommander'
  | 'platoonCommander'
  | 'engineer'
  | 'mine'
  | 'bomb'
  // 仅用于信息裁剪占位，不会出现在真实棋盘 / 阵型中
  | 'hidden'

export type NodeKind = 'normal' | 'camp' | 'hq' | 'center'

export interface Vec {
  x: number
  y: number
}

export interface BoardNode {
  id: string
  seat: Seat | null
  r: number
  c: number
  kind: NodeKind
  x: number
  y: number
}

export interface Piece {
  id: string
  type: PieceType
  owner: Seat
}

export type Board = Record<string, Piece | null>

export interface RailEdge {
  id: string
  a: string
  b: string
  arc: boolean
}

export interface RailIncidence {
  edgeId: string
  to: string
  dir: Vec
  arc: boolean
}

export interface Move {
  from: string
  to: string
  path?: string[]
}

// 暗棋中玩家给棋子背面添加的本地标记，只保存在当前浏览器，不参与联机同步
export type PieceMark =
  | 'alert'
  | 'question'
  | 'big'
  | 'small'
  | 'bar1'
  | 'bar2'
  | 'bar3'
  | PieceType

export type CombatOutcome =
  | 'move'
  | 'attackerWins'
  | 'defenderWins'
  | 'bothDie'
  | 'flagCaptured'

export interface MoveRecord {
  index: number
  seat: Seat
  from: string
  to: string
  pieceType: PieceType
  pieceId: string
  capturedType: PieceType | null
  capturedOwner: Seat | null
  outcome: CombatOutcome
  // 司令是否在本步阵亡：属于公开信息，暗棋模式下也不裁剪
  commanderDown: boolean
  // 军旗是否在本步被夺或被炸：属于公开信息，用于结算音效优先级
  flagDown?: boolean
}

export interface GameState {
  board: Board
  turn: Seat
  moveCount: number
  noCaptureMoves: number
  eliminated: Record<Seat, boolean>
  revealedFlags: Record<Seat, boolean>
  winner: Team | 'draw' | null
  lastMove: Move | null
  record: MoveRecord | null
  // 双人对战等特殊赛制可覆盖默认阵营；未设置时按 0/2、1/3 分队
  teams?: Record<Seat, Team>
  // 实际参赛座位：双人局空位为 false；未设置时（旧存档 / 快照）按 teams 与出局状态回退推断
  participants?: Record<Seat, boolean>
}

export type VisibilityMode = 'open' | 'partner' | 'dark'

export type BattleMode = 'hotseat' | 'ai' | 'online'

export type AiDifficulty = 'random' | 'heuristic' | 'search' | 'mcts'

export type AnimationLevel = 'full' | 'reduced'

export type BattleFxLevel = 'full' | 'simple'

export type ThemeId = 'classic' | 'fieldHQ' | 'chibiAcademy' | 'inkLegion'

export type PieceSkinId = 'theme' | 'classic'

export type PieceFontSize = 'small' | 'medium' | 'large'

export interface VolumeSettings {
  move: number
  battle: number
  countdown: number
}

export interface Settings {
  mode: BattleMode
  visibility: VisibilityMode
  wordMode: 'two' | 'one'
  sound: boolean
  autoRotate: boolean
  aiDifficulty: AiDifficulty
  aiTimeBudgetMs: number
  colorBlindAssist: boolean
  animationLevel: AnimationLevel
  battleFxLevel: BattleFxLevel
  lowPerformanceMode: boolean
  battleResultCard: boolean
  battleRuleHints: boolean
  theme: ThemeId
  pieceSkin: PieceSkinId
  materialTexture: boolean
  avatarAnimate: boolean
  characterDialogue: boolean
  showMovedMarker: boolean
  uiScale: number
  pieceFontSize: PieceFontSize
  highContrast: boolean
  volumes: VolumeSettings
}

export interface PlayerProfile {
  seat: Seat
  name: string
  score: number
  games: number
  wins: number
  avatar: number
}

export interface SetupValidationError {
  code: string
  message: string
  nodeIds: string[]
}

export type Layout = Record<string, PieceType>
