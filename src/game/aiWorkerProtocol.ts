import type { LayoutPriorMode } from './aiBelief.ts'
import type { AiTuning } from './aiTuning.ts'
import type {
  AiDifficulty,
  GameState,
  Move,
  MoveRecord,
  Seat,
  VisibilityMode,
} from './types.ts'

export interface AiWorkerRequest {
  id: number
  game: GameState
  seat: Seat
  visibility: VisibilityMode
  difficulty: AiDifficulty
  timeBudgetMs: number
  records: MoveRecord[]
  layoutPrior?: LayoutPriorMode
  layoutPriorSeats?: Seat[]
  tuning?: Partial<AiTuning>
}

export interface AiWorkerResponse {
  id: number
  move: Move | null
  elapsedMs: number
  error?: string
}
