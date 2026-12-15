import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, mkdir, open, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { createConnection } from 'node:net'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { appDefinition, appFrame, type DesktopCommand, type DesktopWorker, type Interaction, type StreamMode } from '../../core/contract/desktop-app.js'
import { hasErrorCode } from '../../core/util/errors.js'

const unavailable = ['ENOENT', 'ECONNREFUSED', 'ETIMEDOUT', 'EACCES']
async function copyFile(source: string, target: string, mode: number) {
  const input = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await input.stat()
    if (!info.isFile() || info.nlink !== 1 || info.size > 128 * 1024 * 1024) throw new Error('Expected a regular file of at most 128 MiB')
    const output = await open(target, 'wx', mode)
    try {
      if (info.size) await pipeline(input.createReadStream({ end: info.size - 1 }), output.createWriteStream())
      await chmod(target, mode)
    } finally { await output.close() }
  } finally { await input.close() }
}

export class DesktopWorkerClient implements DesktopWorker {
  constructor(private readonly root: string) {}

  private async post(path: string, data: object, timeout: number): Promise<unknown> {
    const body = Buffer.from(JSON.stringify(data))
    return await new Promise<unknown>((resolve, reject) => {
      const req = request({ socketPath: join(this.root, 'worker.sock'), method: 'POST', path, agent: false,
        headers: { 'Content-Length': body.length, 'Content-Type': 'application/json' } }, response => {
        const chunks: Buffer[] = []
        let length = 0
        response.on('data', (chunk: Buffer) => {
          length += chunk.length
          if (length > 4 * 1024 * 1024) response.destroy(new Error('Oversized engine response'))
          else chunks.push(chunk)
        })
        response.on('error', reject)
        response.on('end', () => {
          try {
            const result: unknown = JSON.parse(Buffer.concat(chunks).toString())
            if (response.statusCode !== 200) throw new Error(z.object({ error: z.string() }).parse(result).error)
            resolve(result)
          } catch (error) { reject(error instanceof Error ? error : new Error(String(error))) }
        })
      })
      req.setTimeout(timeout, () => req.destroy(Object.assign(new Error('The application worker did not respond'), { code: 'ETIMEDOUT' })))
      req.on('error', reject)
      req.end(body)
    })
  }

  async catalog() {
    try {
      const result = await this.post('/health', {}, 1500)
      return z.object({ apps: z.array(appDefinition) }).parse(result).apps
    } catch (error) {
      if (unavailable.some(code => hasErrorCode(error, code))) return []
      throw error
    }
  }

  connect(session: string, endpoint: StreamMode) {
    return createConnection({ path: join(this.root, z.uuid().parse(session), endpoint) })
  }

  async desktop(command: DesktopCommand, files: { input?: string; output?: string } = {}) {
    await this.job(command, files, ['saved'], undefined)
  }

  async interact(command: Interaction, signal: AbortSignal) {
    // GUI requests and responses fit in the socket message. No staging files.
    const result = await this.dispatch(randomUUID(), command, signal)
    return command.action === 'observe' ? appFrame.parse(result) : undefined
  }

  private async dispatch(job: string, command: object, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const cancel = () => {
      // Wait for /run to finish cleanup before releasing the exclusive slot.
      void this.post('/cancel', { job }, 3000).catch((error: unknown) => process.emitWarning(String(error)))
    }
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const result = await this.post('/run', { ...command, job }, 220_000)
      signal?.throwIfAborted()
      return result
    } finally { signal?.removeEventListener('abort', cancel) }
  }

  protected async job(command: object, files: { input?: string; output?: string }, names: string[], signal?: AbortSignal) {
    signal?.throwIfAborted()
    const job = randomUUID()
    const directory = join(this.root, job)
    const input = files.input ? extname(files.input).slice(1) : undefined
    await mkdir(directory, { mode: 0o770 })
    try {
      await chmod(directory, 0o770)
      if (files.input && input) await copyFile(files.input, join(directory, 'input.' + input), 0o640)
      const result = await this.dispatch(job, { ...command, input }, signal)
      if (files.output) {
        for (const name of names) await copyFile(join(directory, name), join(files.output, name), 0o600)
      }
      return result
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}
