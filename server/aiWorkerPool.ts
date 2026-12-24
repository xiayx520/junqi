import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { GameState, Move, MoveRecord, Seat, VisibilityMode } from '../src/game/types.ts'

export interface AiWorkerJob {
  game: GameState
  seat: Seat
  visibility: VisibilityMode
  records: MoveRecord[]
  timeBudgetMs: number
}

export interface AiWorkerRequest extends AiWorkerJob {
  id: number
}

export interface AiWorkerResponse {
  id: number
  move: Move | null
  error?: string
}

export interface AiWorkerHandle {
  id: number
  result: Promise<Move | null>
}

interface PendingJob {
  request: AiWorkerRequest
  resolve: (move: Move | null) => void
  timeout?: ReturnType<typeof setTimeout>
}

interface WorkerSlot {
  worker: Worker
  job: PendingJob | null
  failed: boolean
}

export interface AiWorkerPoolOptions {
  maxWorkers?: number
  maxQueue?: number
  jobTimeoutMs?: number
}

// 有界 Worker 池：满载时拒绝新任务，由调用方使用轻量合法着法降级。
export class AiWorkerPool {
  private readonly maxWorkers: number
  private readonly maxQueue: number
  private readonly jobTimeoutMs: number
  private readonly workers: WorkerSlot[] = []
  private readonly queue: PendingJob[] = []
  private nextId = 1
  private closed = false

  constructor(options: AiWorkerPoolOptions = {}) {
    this.maxWorkers = Math.max(1, options.maxWorkers ?? 2)
    this.maxQueue = Math.max(0, options.maxQueue ?? 8)
    this.jobTimeoutMs = Math.max(1000, options.jobTimeoutMs ?? 6000)
  }

  submit(job: AiWorkerJob): AiWorkerHandle | null {
    if (this.closed) return null
    const idle = this.workers.find((slot) => !slot.failed && slot.job === null)
    if (!idle && this.workers.length >= this.maxWorkers && this.queue.length >= this.maxQueue) {
      return null
    }

    const id = this.nextId++
    let resolveResult!: (move: Move | null) => void
    const result = new Promise<Move | null>((resolveResultPromise) => {
      resolveResult = resolveResultPromise
    })
    const pending: PendingJob = {
      request: {
        ...job,
        game: structuredClone(job.game),
        records: structuredClone(job.records),
        id,
      },
      resolve: resolveResult,
    }

    if (idle) this.run(idle, pending)
    else if (this.workers.length < this.maxWorkers) {
      const slot = this.createWorker()
      if (!slot) {
        pending.resolve(null)
        return { id, result }
      }
      this.run(slot, pending)
    } else {
      this.queue.push(pending)
    }
    return { id, result }
  }

  private createWorker(): WorkerSlot | null {
    try {
      const worker = new Worker(resolve(process.cwd(), 'server', 'aiWorker.ts'), {
        execArgv: ['--experimental-strip-types'],
      })
      const slot: WorkerSlot = { worker, job: null, failed: false }
      worker.on('message', (response: AiWorkerResponse) => this.finish(slot, response))
      worker.on('error', () => this.fail(slot))
      worker.on('exit', () => {
        if (this.closed) return
        if (slot.job) {
          this.fail(slot)
          return
        }
        slot.failed = true
        const index = this.workers.indexOf(slot)
        if (index >= 0) this.workers.splice(index, 1)
        this.pump()
      })
      worker.unref()
      this.workers.push(slot)
      return slot
    } catch {
      return null
    }
  }

  private run(slot: WorkerSlot, pending: PendingJob) {
    slot.job = pending
    pending.timeout = setTimeout(() => this.fail(slot), this.jobTimeoutMs)
    pending.timeout.unref?.()
    try {
      slot.worker.postMessage(pending.request)
    } catch {
      this.fail(slot)
    }
  }

  private finish(slot: WorkerSlot, response: AiWorkerResponse) {
    const pending = slot.job
    if (!pending || pending.request.id !== response.id) return
    if (pending.timeout) clearTimeout(pending.timeout)
    slot.job = null
    if (response.error) console.warn(`[junqi] AI Worker 计算失败：${response.error}`)
    pending.resolve(response.move)
    this.pump()
  }

  private fail(slot: WorkerSlot) {
    if (slot.failed) return
    slot.failed = true
    const pending = slot.job
    slot.job = null
    if (pending) {
      if (pending.timeout) clearTimeout(pending.timeout)
      pending.resolve(null)
    }
    const index = this.workers.indexOf(slot)
    if (index >= 0) this.workers.splice(index, 1)
    void slot.worker.terminate()
    if (!this.closed) this.pump()
  }

  private pump() {
    if (this.closed) return
    while (this.queue.length > 0) {
      let slot = this.workers.find((candidate) => !candidate.failed && candidate.job === null)
      if (!slot && this.workers.length < this.maxWorkers) slot = this.createWorker() ?? undefined
      if (!slot) return
      const pending = this.queue.shift()
      if (pending) this.run(slot, pending)
    }
  }

  async close() {
    if (this.closed) return
    this.closed = true
    for (const pending of this.queue.splice(0)) pending.resolve(null)
    const terminating: Promise<number>[] = []
    for (const slot of this.workers.splice(0)) {
      const pending = slot.job
      slot.job = null
      if (pending) {
        if (pending.timeout) clearTimeout(pending.timeout)
        pending.resolve(null)
      }
      terminating.push(slot.worker.terminate())
    }
    await Promise.all(terminating)
  }
}
