import { parentPort } from 'node:worker_threads'
import { chooseAiMove } from '../src/game/ai.ts'
import type { AiWorkerRequest, AiWorkerResponse } from './aiWorkerPool.ts'

const port = parentPort
if (!port) throw new Error('AI worker must run in a worker thread')

port.on('message', (request: AiWorkerRequest) => {
  const response: AiWorkerResponse = { id: request.id, move: null }
  try {
    response.move = chooseAiMove(request.game, request.seat, request.visibility, {
      difficulty: 'mcts',
      records: request.records,
      timeBudgetMs: request.timeBudgetMs,
    })
  } catch (error) {
    response.error = error instanceof Error ? error.name : 'UnknownError'
  }
  port.postMessage(response)
})
