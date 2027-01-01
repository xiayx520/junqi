import { chooseAiMove } from './ai.ts'
import type { AiWorkerRequest, AiWorkerResponse } from './aiWorkerProtocol.ts'

interface WorkerScope {
  onmessage: ((event: MessageEvent<AiWorkerRequest>) => void) | null
  postMessage: (message: AiWorkerResponse) => void
}

const scope = self as unknown as WorkerScope

// AI 决策放入 Worker 执行，避免深度搜索阻塞棋盘动画与交互
scope.onmessage = (event) => {
  const request = event.data
  const started = performance.now()
  try {
    const move = chooseAiMove(request.game, request.seat, request.visibility, {
      difficulty: request.difficulty,
      timeBudgetMs: request.timeBudgetMs,
      records: request.records,
      layoutPrior: request.layoutPrior,
      layoutPriorSeats: request.layoutPriorSeats,
      tuning: request.tuning,
    })
    scope.postMessage({
      id: request.id,
      move,
      elapsedMs: performance.now() - started,
    })
  } catch (error) {
    scope.postMessage({
      id: request.id,
      move: null,
      elapsedMs: performance.now() - started,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
