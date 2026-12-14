import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { max3DBytes } from '../../../../src/core/contract/creativity-3d.js'
import { hash } from '../../../../src/harness/creativity-3d/project.js'
import { Uploads } from '../../../../src/harness/creativity-3d/uploads.js'
import { Work, WorkQueue } from '../../../../src/harness/creativity-3d/work.js'

const bytes = Buffer.from('solid\nendsolid')
const stream = (truncated = false) => Object.assign(Readable.from([bytes]), { truncated })

describe('3D upload ownership', () => {
  it('shares capacity across small multipart bodies and enforces the reserved upper bound', async () => {
    const uploads = new Uploads(bytes.length * 2)
    await expect(uploads.receive('a', stream(), bytes.length - 1)).rejects.toThrow('declared length')
    expect(uploads.busy('a')).toBe(false)
    await expect(uploads.receive('a', stream(), NaN)).rejects.toThrow('BUSY')
    const first = await uploads.receive('a', stream(), bytes.length + 1)
    try {
      const second = await uploads.receive('a', stream(), bytes.length)
      try { await expect(uploads.receive('a', stream(), bytes.length)).rejects.toThrow('BUSY') }
      finally { await second.dispose() }
    } finally { await first.dispose() }
    expect(uploads.busy('a')).toBe(false)
  })

  it('reserves bytes per workspace and Runner and releases them on cancellation before dequeue', async () => {
    const uploads = new Uploads(max3DBytes, max3DBytes + bytes.length)
    const queue = new WorkQueue()
    const upload = await uploads.receive('a', stream())
    let resume!: () => void
    const wait = new Promise<void>(resolve => { resume = resolve })
    const blocker = new Work('b', randomUUID(), 'first', randomUUID())
    const job = new Work('a', randomUUID(), 'second', randomUUID(), upload)
    try {
      expect(await readFile(upload.path)).toEqual(bytes)
      expect(upload.digest).toBe(hash(bytes))
      await expect(uploads.receive('a', stream())).rejects.toThrow('BUSY')
      const other = await uploads.receive('b', stream())
      try { await expect(uploads.receive('c', stream())).rejects.toThrow('BUSY') }
      finally { await other.dispose() }
      await queue.enqueue(blocker, true, async () => { await wait; return {} })
      await queue.enqueue(job, true, () => Promise.resolve({}))
      expect(await queue.action('a', job.id, true)).toMatchObject({ phase: 'cancelled' })
      await expect(stat(upload.path)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(uploads.busy('a')).toBe(false)
    } finally {
      resume()
      await queue.close()
      await upload.dispose()
    }
  })

  it('does not retain reservations for truncated or interrupted input', async () => {
    const uploads = new Uploads()
    await expect(uploads.receive('a', stream(true))).rejects.toThrow('128 MiB')
    const broken = Object.assign(Readable.from((function* () {
      yield bytes
      throw new Error('interrupted')
    })()), { truncated: false })
    await expect(uploads.receive('a', broken)).rejects.toThrow('interrupted')
    expect(uploads.busy('a')).toBe(false)
  })
})
