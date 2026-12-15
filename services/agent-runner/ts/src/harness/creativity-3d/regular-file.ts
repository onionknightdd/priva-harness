import { createHash } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { basename } from 'node:path'
import { assetByteLimit, max3DBytes } from '../../core/contract/creativity-3d.js'

export const altered = 'The model changed outside the project. Import a new copy.'

// Cache only after checking the opened inode, including change time (even
// when an external writer restores mtime). Never follow a link or read a FIFO.
export async function regularFile(path: string, limit = max3DBytes) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat({ bigint: true })
    if (!stat.isFile() || stat.nlink !== 1n || !stat.size || stat.size > limit) throw new Error('Invalid 3D project file')
    return { handle, stat, path }
  } catch (error) {
    await handle.close()
    throw error
  }
}

export type RegularFile = Awaited<ReturnType<typeof regularFile>>
function identity(stat: BigIntStats) {
  return [stat.dev, stat.ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs, stat.size, stat.nlink].join(':')
}

// Keep concurrent requests on one verification. Size is charged before
// starting the read. Eviction drops only the reference, never an active file.
export class FileSnapshots<T> {
  private readonly entries = new Map<string, { value: Promise<T>; weight: number }>()
  private total = 0

  constructor(private readonly capacity: number, private readonly maxEntries: number) {}

  async read(file: RegularFile, load: (handle: FileHandle, size: number) => Promise<T>, weight = Number(file.stat.size)) {
    const stamp = identity(file.stat)
    const key = file.path + ':' + stamp
    const saved = this.entries.get(key)
    if (saved) {
      this.entries.delete(key)
      this.entries.set(key, saved)
      return await saved.value
    }
    while (this.entries.size && (this.total + weight > this.capacity || this.entries.size >= this.maxEntries)) {
      const first = this.entries.keys().next().value
      if (!first) break
      this.remove(first)
    }
    const value = load(file.handle, Number(file.stat.size)).then(async data => {
      if (identity(await file.handle.stat({ bigint: true })) !== stamp) throw new Error(altered)
      return data
    })
    this.total += weight
    this.entries.set(key, { value, weight })
    try { return await value }
    catch (error) {
      if (this.entries.get(key)?.value === value) this.remove(key)
      throw error
    }
  }

  private remove(key: string) {
    this.total -= this.entries.get(key)?.weight ?? 0
    this.entries.delete(key)
  }
}

const digests = new FileSnapshots<string>(512, 512)
const hashSlots = [Promise.resolve(), Promise.resolve()]

async function digest(handle: FileHandle, size: number) {
  // Reuse a single buffer per active hash. Yield between chunks for control,
  // WebSocket and cancellation requests, even with a fully warm OS cache.
  const previous = hashSlots.shift()
  let release!: () => void
  hashSlots.push(new Promise<void>(resolve => { release = resolve }))
  await previous
  try {
    const hash = createHash('sha256')
    const chunk = Buffer.allocUnsafe(Math.min(256 * 1024, size))
    for (let offset = 0; offset < size;) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, size - offset), offset)
      if (!bytesRead) throw new Error(altered)
      hash.update(chunk.subarray(0, bytesRead))
      offset += bytesRead
    }
    return hash.digest('hex')
  } finally { release() }
}

export async function verifiedFile(path: string, expected?: { bytes: number; digest: string }) {
  const file = await regularFile(path, assetByteLimit(basename(path)))
  try {
    const bytes = Number(file.stat.size)
    if (expected && expected.bytes !== bytes) throw new Error(altered)
    const hash = await digests.read(file, digest, 1)
    if (expected && hash !== expected.digest) throw new Error(altered)
    return { ...file, bytes, digest: hash }
  } catch (error) {
    await file.handle.close()
    throw error
  }
}
