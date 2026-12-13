export type MotionResult = Record<string, unknown>

export interface MotionWorker {
  readonly directory: string
  readonly studio?: string
  lastUsed: number
  readonly idle: boolean
  readonly busy: boolean
  call(name: string, args: MotionResult, source?: 'mcp'): Promise<MotionResult>
  close(): Promise<void>
}

export interface MotionRuntime {
  start(directory: string, onClose: () => void, onRendered: (jobId: string) => void): MotionWorker
  open(worker: MotionWorker, projectId: string, parent: string): Promise<{ key: string; url: string }>
  assertProject(worker: MotionWorker, key: string, projectId: string): void
  heartbeat(worker: MotionWorker, key: string, saving: boolean, release: boolean): void
  saving(worker: MotionWorker, projectId: unknown): boolean
  expire(worker?: MotionWorker, projectId?: string): void
  close(): void
}
