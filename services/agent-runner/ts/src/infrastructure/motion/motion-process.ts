import { fork, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import type { MotionResult, MotionWorker } from '../../core/contract/motion.js'

export const runtimeRoot = fileURLToPath(new URL('./', import.meta.resolve('@priva/openmotion/worker')))

interface Response {
  id: string
  result: MotionResult
  error?: string
  studio?: string
  finished?: string
}

export class MotionProcess implements MotionWorker {
  private readonly child: ChildProcess
  private readonly pending = new Map<string, { resolve(value: MotionResult): void; reject(error: Error): void }>()
  private closed = false
  studio?: string
  lastUsed = Date.now()

  constructor(readonly directory: string, onClose: () => void, onRendered: (jobId: string) => void) {
    const entry = join(runtimeRoot, 'worker.mjs')
    const preload = join(runtimeRoot, 'offline.mjs')
    if (!existsSync(join(runtimeRoot, 'studio/build/index.html'))) throw new Error('Run npm run build:motion in services/agent-runner/ts.')
    const browser = process.env['HYPERFRAMES_BROWSER_PATH'] ?? (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium')
    if (!existsSync(browser)) throw new Error('Set HYPERFRAMES_BROWSER_PATH to an installed Chromium executable')
    this.child = fork(entry, [], {
      cwd: runtimeRoot, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      env: {
        PATH: process.env['PATH'], HOME: directory, LANG: 'C.UTF-8', TMPDIR: process.env['TMPDIR'],
        NODE_OPTIONS: '--import=' + pathToFileURL(preload).href,
        MOTION_DATA_DIR: directory, HYPERFRAMES_HISTORY_ROOT: join(directory, 'history'),
        PRIVA_CHROMIUM: browser, HYPERFRAMES_BROWSER_PATH: join(runtimeRoot, 'chromium.sh'),
        HYPERFRAMES_FFMPEG_PATH: join(runtimeRoot, 'ffmpeg.sh'),
        PRODUCER_LOW_MEMORY_MODE: 'true', HYPERFRAMES_PROXY_MAX_CONCURRENCY: '1',
        HYPERFRAMES_NO_UPDATE_CHECK: '1', HYPERFRAMES_NO_AUTO_INSTALL: '1', HYPERFRAMES_NO_OPTIONAL_INSTALL: '1',
        HYPERFRAMES_NO_TELEMETRY: '1', OPENMOTION_TELEMETRY: '0', DO_NOT_TRACK: '1',
      },
    })
    this.child.on('message', (data: Response) => {
      if (data.finished) { onRendered(data.finished); return }
      const request = this.pending.get(data.id)
      if (!request) return
      if (data.studio) this.studio = data.studio
      this.pending.delete(data.id)
      this.lastUsed = Date.now()
      if (data.error) request.reject(new Error(data.error))
      else request.resolve(data.result)
    })
    const close = (error: Error) => {
      if (this.closed) return
      this.closed = true
      for (const request of this.pending.values()) request.reject(error)
      this.pending.clear()
      onClose()
    }
    this.child.once('error', close)
    this.child.once('exit', (code, signal) => close(new Error('Motion process exited: ' + String(signal ?? code))))
  }

  get busy(): boolean { return this.pending.size > 0 }
  get idle(): boolean { return this.pending.size === 0 && this.lastUsed < Date.now() - 120_000 }

  async call(name: string, args: MotionResult, source?: 'mcp'): Promise<MotionResult> {
    if (this.closed) throw new Error('Motion process stopped')
    const id = randomUUID()
    this.lastUsed = Date.now()
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('Motion request timed out. Check the project before retrying.'))
      }, 140_000)
      this.pending.set(id, {
        resolve: value => { clearTimeout(timeout); resolve(value) },
        reject: error => { clearTimeout(timeout); reject(error) },
      })
      this.child.send({ id, name, args, source }, error => {
        if (!error) return
        this.pending.get(id)?.reject(error)
        this.pending.delete(id)
      })
    })
  }

  async close(): Promise<void> {
    if (this.closed) return
    // The worker owns a second Studio process. Wait for both before removing its files.
    await new Promise<void>(resolve => {
      this.child.once('exit', () => resolve())
      if (this.child.connected) this.child.disconnect()
    })
  }
}
