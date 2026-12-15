import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { max3DBytes } from '../../core/contract/creativity-3d.js'

export class Upload {
  claimed = false
  private cleanup?: Promise<void>

  constructor(readonly path: string, readonly digest: string, private readonly release: () => Promise<void>) {}

  dispose() {
    return this.cleanup ??= this.release()
  }
}

// The multipart body length is an upper bound on file size, including fields
// and framing. Charge the full file limit when streaming without a length.
export class Uploads {
  private readonly sizes = new Map<string, number>()
  private total = 0

  constructor(private readonly perWorkspace = 2 * max3DBytes, private readonly capacity = 4 * max3DBytes) {}

  busy(workspace: string) {
    return this.sizes.has(workspace)
  }

  private adjust(workspace: string, delta: number) {
    this.total += delta
    const size = (this.sizes.get(workspace) ?? 0) + delta
    if (size) this.sizes.set(workspace, size)
    else this.sizes.delete(workspace)
  }

  async receive(workspace: string, stream: Readable & { truncated: boolean }, length?: number, limit = max3DBytes) {
    const reserve = length && Number.isSafeInteger(length) && length > 0 ? Math.min(length, limit) : limit
    if (this.total + reserve > this.capacity || (this.sizes.get(workspace) ?? 0) + reserve > this.perWorkspace) {
      throw new Error('BUSY: Finish or cancel pending 3D uploads before importing more files')
    }
    this.adjust(workspace, reserve)
    let folder: string | undefined
    try {
      folder = await mkdtemp(join(tmpdir(), 'priva-3d-upload-'))
      const path = join(folder, 'model')
      const hash = createHash('sha256')
      let bytes = 0
      const inspect = new Transform({
        transform(chunk: Buffer, _, done) {
          bytes += chunk.length
          if (bytes > reserve) { done(new Error(`Upload exceeds the declared length or ${limit / 1048576} MiB`)); return }
          hash.update(chunk)
          done(null, chunk)
        },
      })
      await pipeline(stream, inspect, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
      if (stream.truncated || !bytes) throw new Error(`Choose a non-empty model up to ${limit / 1048576} MiB`)
      this.adjust(workspace, bytes - reserve)
      return this.pending(workspace, folder, path, bytes, hash.digest('hex'))
    } catch (error) {
      this.adjust(workspace, -reserve)
      if (folder) await rm(folder, { recursive: true, force: true })
      throw error
    }
  }

  private pending(workspace: string, folder: string, path: string, bytes: number, digest: string) {
    return new Upload(path, digest, async () => {
      try { await rm(folder, { recursive: true, force: true }) }
      finally { this.adjust(workspace, -bytes) }
    })
  }
}
