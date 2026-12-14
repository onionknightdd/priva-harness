import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { errorMessage } from '../../core/util/errors.js'
import type { Upload } from './uploads.js'

export type Result = Record<string, unknown>
export type Phase = 'queued' | 'running' | 'validating' | 'publishing' | 'completed' | 'failed' | 'cancelled'
type Slot = 'engine' | 'file'

export class Work {
  readonly id = randomUUID()
  readonly abort = new AbortController()
  readonly signal: AbortSignal = this.abort.signal
  private readonly folders: string[] = []
  phase: Phase = 'queued'
  error?: string
  result?: Result
  constructor(readonly workspace: string, readonly projectId: string, readonly fingerprint: string, readonly requestId: string,
    readonly upload?: Upload) {}

  async stage(create: () => Promise<string>) {
    const folder = await create()
    this.folders.push(folder)
    return folder
  }

  async cleanup() {
    for (const path of this.folders) await rm(path, { recursive: true, force: true })
  }

  get done() {
    return ['completed', 'failed', 'cancelled'].includes(this.phase)
  }

  status(): Result {
    return { jobId: this.id, projectId: this.projectId, phase: this.phase, error: this.error, result: this.result }
  }
}

// One CPU job and one independent file operation can run at a time. Queue
// behind the project's previous writer *before* reserving either slot.
export class WorkQueue {
  private readonly jobs = new Map<string, Work>()
  private readonly frozen = new Set<string>()
  private readonly tails = new Map<string, Promise<void>>()

  private serial<T>(key: string, operation: () => Promise<T>) {
    const result = (this.tails.get(key) ?? Promise.resolve()).then(operation)
    const release = () => { if (this.tails.get(key) === tail) this.tails.delete(key) }
    const tail = result.then(release, release)
    this.tails.set(key, tail)
    return result
  }

  withProject<T>(workspace: string, id: string, operation: () => Promise<T>) {
    return this.serial(workspace + '/' + id, operation)
  }

  checkIdle(workspace: string) {
    if (Array.from(this.jobs.values()).some(job => job.workspace === workspace && !job.done)) {
      throw new Error('BUSY: Wait for active 3D operations before deleting the session')
    }
  }

  freeze(workspace: string) {
    this.checkIdle(workspace)
    this.frozen.add(workspace)
  }

  release(workspace: string) {
    this.frozen.delete(workspace)
  }

  assertAvailable(workspace: string) {
    if (this.frozen.has(workspace)) throw new Error('BUSY: Workspace is being deleted')
  }

  async action(workspace: string, id: string, cancel: boolean, projectId?: string) {
    const job = this.jobs.get(id)
    if (job?.workspace !== workspace || projectId && job.projectId !== projectId) throw new Error('NOT_FOUND: Unknown 3D job')
    if (cancel && !job.done && job.phase !== 'publishing') {
      job.abort.abort()
      if (job.phase === 'queued') {
        await job.upload?.dispose()
        job.phase = 'cancelled'
        job.error = '3D job cancelled'
      }
    }
    return job.status()
  }

  async enqueue(work: Work, background: boolean, operation: (job: Work, slot: Slot) => Promise<Result>, chooseSlot: () => Slot = () => 'engine') {
    this.assertAvailable(work.workspace)
    for (const job of this.jobs.values()) {
      if (job.workspace !== work.workspace || job.requestId !== work.requestId) continue
      if (job.fingerprint !== work.fingerprint) throw new Error('VERSION_CONFLICT: Request ID already used for another operation')
      if (!background && job.result) return job.result
      if (!background && job.error) throw new Error(job.error)
      return job.status()
    }
    if (this.jobs.size >= 100) {
      for (const [key, job] of this.jobs) {
        if (job.done) this.jobs.delete(key)
        if (this.jobs.size < 80) break
      }
    }
    if (this.jobs.size >= 100) throw new Error('BUSY: Too many pending 3D jobs')
    this.jobs.set(work.id, work)
    if (work.upload) work.upload.claimed = true
    const run = async (slot: Slot) => {
      try {
        work.signal.throwIfAborted()
        work.phase = 'running'
        work.result = await operation(work, slot)
        work.phase = 'completed'
      } catch (error) {
        work.phase = work.signal.aborted ? 'cancelled' : 'failed'
        work.error = work.signal.aborted ? '3D job cancelled' : errorMessage(error)
        await work.cleanup()
      } finally { await work.upload?.dispose() }
    }
    const running = this.withProject(work.workspace, work.projectId, () => {
      const slot = chooseSlot()
      return this.serial(slot, () => run(slot))
    })
    if (background) {
      void running.catch((error: unknown) => process.emitWarning(errorMessage(error)))
      return work.status()
    }
    await running
    if (!work.result) throw new Error(work.error)
    return work.result
  }

  async close() {
    await Promise.all(Array.from(this.jobs.values(), job => this.action(job.workspace, job.id, true)))
    await Promise.all(this.tails.values())
  }
}
