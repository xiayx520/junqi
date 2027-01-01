import { chooseAiMove, type AiMoveOptions } from './ai.ts'
import { collectHistoryRecords } from './aiBelief.ts'
import type { AiWorkerRequest, AiWorkerResponse } from './aiWorkerProtocol.ts'
import type { GameState, Move, Seat, VisibilityMode } from './types.ts'

interface PendingRequest {
  resolve: (response: AiWorkerResponse) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  worker: Worker
}

let worker: Worker | null = null
let nextRequestId = 1
const pending = new Map<number, PendingRequest>()

// 所有请求结束后释放空闲 Worker：延迟两个微任务，既允许紧跟在 await 之后的连续请求复用，
// 又避免空闲线程跨批次长期残留
const scheduleIdleRelease = () => {
  queueMicrotask(() => {
    queueMicrotask(() => {
      if (pending.size > 0) return
      const current = worker
      if (current) terminateWorkerInstance(current, 'AI Worker 空闲释放')
    })
  })
}

// 终止指定 Worker 并同时 reject / 清理它名下的全部 pending，避免同批请求悬挂到各自超时
const terminateWorkerInstance = (target: Worker, message: string) => {
  pending.forEach((item, id) => {
    if (item.worker !== target) return
    pending.delete(id)
    clearTimeout(item.timer)
    item.reject(new Error(message))
  })
  if (worker === target) worker = null
  target.terminate()
}

// 仅当目标 Worker 仍是当前 Worker 时才终止，迟到的超时 / 错误不能误杀新建 Worker
const terminateIfCurrent = (target: Worker, message: string) => {
  if (worker !== target) return
  terminateWorkerInstance(target, message)
}

const failAll = (message: string) => {
  const current = worker
  if (current) {
    terminateWorkerInstance(current, message)
    return
  }
  pending.forEach((item) => {
    clearTimeout(item.timer)
    item.reject(new Error(message))
  })
  pending.clear()
}

const ensureWorker = (): Worker => {
  if (worker) return worker
  const next = new Worker(new URL('./aiWorker.ts', import.meta.url), { type: 'module' })
  next.onmessage = (event: MessageEvent<AiWorkerResponse>) => {
    if (worker !== next) return
    const response = event.data
    const item = pending.get(response.id)
    if (!item || item.worker !== next) return
    pending.delete(response.id)
    clearTimeout(item.timer)
    item.resolve(response)
    if (pending.size === 0) scheduleIdleRelease()
  }
  next.onerror = () => {
    if (worker !== next) return
    failAll('AI Worker 运行失败')
  }
  next.onmessageerror = () => {
    if (worker !== next) return
    failAll('AI Worker 消息解析失败')
  }
  worker = next
  return next
}

const sendRequest = (
  request: AiWorkerRequest,
  timeoutMs: number,
): { promise: Promise<AiWorkerResponse>; worker: Worker } => {
  let target: Worker
  const promise = new Promise<AiWorkerResponse>((resolve, reject) => {
    target = ensureWorker()
    const timer = setTimeout(() => {
      const item = pending.get(request.id)
      if (!item) return
      pending.delete(request.id)
      clearTimeout(item.timer)
      reject(new Error('AI Worker 超时'))
      // 只终止该请求所属且仍是当前 Worker 的实例；迟到超时不得影响新 Worker
      terminateIfCurrent(target, 'AI Worker 超时')
    }, Math.max(0, timeoutMs))
    pending.set(request.id, { resolve, reject, timer, worker: target })
    target.postMessage(request)
  })
  return { promise, worker: target! }
}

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
  // rng 是函数、trace 是可变对象，都无法通过 structured-clone 传入 Worker；
  // 调用方启用它们时直接在主线程同步决策，保留与 chooseAiMove 一致的选项语义。
  if (typeof Worker === 'undefined' || options.rng || options.trace) {
    return chooseAiMove(game, seat, visibility, options)
  }

  // 与同步 chooseAiMove 一致：records 为空数组时同样从 history 压缩历史记录
  const records =
    options.records && options.records.length > 0
      ? options.records
      : collectHistoryRecords(game, options.history ?? [])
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
    tuning: options.tuning,
  }
  nextRequestId += 1

  let requestWorker: Worker | null = null
  try {
    // 预算非正或极小意味着已无搜索时间：立即超时回退，不再等待 Worker 的固定宽限
    const timeoutMs = budget <= 0 ? 0 : budget + 5000
    const handle = sendRequest(request, timeoutMs)
    requestWorker = handle.worker
    const response = await handle.promise
    if (response.error) throw new Error(response.error)
    return response.move
  } catch {
    if (requestWorker) terminateIfCurrent(requestWorker, 'AI Worker 请求失败')
    return chooseAiMove(game, seat, visibility, { ...options, records })
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => failAll('AI Worker 已释放'))
}
