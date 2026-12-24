import { chooseAiMove, type AiMoveOptions } from './ai.ts'
import { collectHistoryRecords } from './aiBelief.ts'
import type { AiWorkerRequest, AiWorkerResponse } from './aiWorkerProtocol.ts'
import type { GameState, Move, Seat, VisibilityMode } from './types.ts'

interface PendingRequest {
  resolve: (response: AiWorkerResponse) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

let worker: Worker | null = null
let nextRequestId = 1
const pending = new Map<number, PendingRequest>()

const terminateWorker = () => {
  const current = worker
  worker = null
  current?.terminate()
}

const failAll = (message: string) => {
  pending.forEach((item) => {
    clearTimeout(item.timer)
    item.reject(new Error(message))
  })
  pending.clear()
  terminateWorker()
}

const ensureWorker = (): Worker => {
  if (worker) return worker
  const next = new Worker(new URL('./aiWorker.ts', import.meta.url), { type: 'module' })
  next.onmessage = (event: MessageEvent<AiWorkerResponse>) => {
    const response = event.data
    const item = pending.get(response.id)
    if (!item) return
    pending.delete(response.id)
    clearTimeout(item.timer)
    item.resolve(response)
  }
  next.onerror = () => failAll('AI Worker 运行失败')
  next.onmessageerror = () => failAll('AI Worker 消息解析失败')
  worker = next
  return next
}

const sendRequest = (request: AiWorkerRequest, timeoutMs: number): Promise<AiWorkerResponse> =>
  new Promise((resolve, reject) => {
    const target = ensureWorker()
    const timer = setTimeout(() => {
      pending.delete(request.id)
      reject(new Error('AI Worker 超时'))
    }, Math.max(1000, timeoutMs))
    pending.set(request.id, { resolve, reject, timer })
    target.postMessage(request)
  })

/**
 * 后台搜索入口：浏览器优先使用 Web Worker，Worker 不可用、异常或超时时回退到同步 AI。
 * 传入 history 时会先压缩成战报记录，避免每次思考都克隆整条时间线。
 */
export const chooseAiMoveAsync = async (
  game: GameState,
  seat: Seat,
  visibility: VisibilityMode,
  options: AiMoveOptions = {},
): Promise<Move | null> => {
  if (typeof Worker === 'undefined') {
    return chooseAiMove(game, seat, visibility, options)
  }

  const records = options.records ?? collectHistoryRecords(game, options.history ?? [])
  const budget = options.timeBudgetMs ?? 800
  const request: AiWorkerRequest = {
    id: nextRequestId,
    game,
    seat,
    visibility,
    difficulty: options.difficulty ?? 'heuristic',
    timeBudgetMs: budget,
    records,
    layoutPrior: options.layoutPrior,
    layoutPriorSeats: options.layoutPriorSeats ? [...options.layoutPriorSeats] : undefined,
  }
  nextRequestId += 1

  try {
    const response = await sendRequest(request, budget + 5000)
    if (response.error) throw new Error(response.error)
    return response.move
  } catch {
    terminateWorker()
    return chooseAiMove(game, seat, visibility, { ...options, records })
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => failAll('AI Worker 已释放'))
}
