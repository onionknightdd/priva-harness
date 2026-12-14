import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, mkdir, open, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { createConnection } from 'node:net'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { engineResult, max3DBytes, type CreativityEngine, type EngineRequest } from '../../core/contract/creativity-3d.js'
import { hasErrorCode } from '../../core/util/errors.js'

const unavailable = ['ENOENT', 'ECONNREFUSED', 'ETIMEDOUT', 'EACCES']
async function copyFile(source: string, target: string, mode: number) {
  const input = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await input.stat()
    if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > max3DBytes) throw new Error('Expected a regular file of at most 128 MiB')
    const output = await open(target, 'wx', mode)
    try {
      await pipeline(input.createReadStream({ end: info.size - 1 }), output.createWriteStream())
      await chmod(target, mode)
    } finally { await output.close() }
  } finally { await input.close() }
}

export class WorkerClient implements CreativityEngine {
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
      req.setTimeout(timeout, () => req.destroy(Object.assign(new Error('The 3D engine did not respond'), { code: 'ETIMEDOUT' })))
      req.on('error', reject)
      req.end(body)
    })
  }

  async available() {
    try {
      const result = await this.post('/health', {}, 1500)
      return z.object({ engines: z.array(z.enum(['freecad', 'blender'])).length(2) }).safeParse(result).success
    } catch (error) {
      if (unavailable.some(code => hasErrorCode(error, code))) return false
      throw error
    }
  }

  connect(session: string, endpoint: 'watch' | 'input') {
    return createConnection({ path: join(this.root, z.uuid().parse(session), endpoint) })
  }

  async run(command: EngineRequest, files: { input?: string; output?: string }, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const job = randomUUID()
    const directory = join(this.root, job)
    const input = files.input ? extname(files.input).slice(1) : undefined
    const cancel = () => {
      // Keep the directory until /run acknowledges termination or times out.
      void this.post('/cancel', { job }, 3000).catch((error: unknown) => process.emitWarning(String(error)))
    }
    await mkdir(directory, { mode: 0o770 })
    try {
      await chmod(directory, 0o770)
      if (files.input && input) await copyFile(files.input, join(directory, 'input.' + input), 0o640)
      signal?.throwIfAborted()
      signal?.addEventListener('abort', cancel, { once: true })
      const result = engineResult.parse(await this.post('/run', { ...command, job, input }, 220_000))
      signal?.throwIfAborted()
      if (files.output) {
        const names = command.action === 'render' ? ['render.png'] : command.action === 'manufacture'
          ? { check: [], stl: ['mesh.stl'], '3mf': ['mesh.3mf'], bundle: ['mesh.stl', 'mesh.3mf'] }[command.target]
          : command.engine === 'blender' ? ['source.blend', 'preview.glb'] : ['source.FCStd', 'preview.step']
        for (const name of names) await copyFile(join(directory, name), join(files.output, name), 0o600)
      }
      return result
    } finally {
      signal?.removeEventListener('abort', cancel)
      await rm(directory, { recursive: true, force: true })
    }
  }
}
