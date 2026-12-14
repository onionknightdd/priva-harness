import { link, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { altered, FileSnapshots, regularFile, verifiedFile } from '../../../../src/harness/creativity-3d/regular-file.js'

describe('3D file snapshots', () => {
  let dir: string
  let path: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'priva-snapshot-'))
    path = join(dir, 'source.stl')
    await writeFile(path, 'first')
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('shares a pending read across handles and permits a retry after an error', async () => {
    const cache = new FileSnapshots<string>(10, 2)
    const first = await regularFile(path)
    const second = await regularFile(path)
    try {
      const fail = vi.fn(() => Promise.reject(new Error('read failed')))
      const pending = [first, second].map(file => cache.read(file, fail))
      for (const read of pending) await expect(read).rejects.toThrow('read failed')
      expect(fail).toHaveBeenCalledTimes(1)
      const load = vi.fn(() => Promise.resolve('data'))
      expect(await cache.read(first, load)).toBe('data')
      expect(await cache.read(second, load)).toBe('data')
      expect(load).toHaveBeenCalledTimes(1)
    } finally {
      await first.handle.close()
      await second.handle.close()
    }
  })

  it('discards a read if the underlying file changes during verification', async () => {
    const cache = new FileSnapshots<string>(10, 2)
    const file = await regularFile(path)
    try {
      await expect(cache.read(file, async () => {
        await writeFile(path, 'changed')
        return 'first'
      })).rejects.toThrow(altered)
    } finally { await file.handle.close() }
  })

  it('does not trust a replacement of the same size or another hard link', async () => {
    const file = await verifiedFile(path)
    await file.handle.close()
    const other = join(dir, 'other.stl')
    await link(path, other)
    await expect(verifiedFile(path, file)).rejects.toThrow('Invalid 3D project file')
    await rm(other)
    await writeFile(other, 'other')
    await rename(other, path)
    await expect(verifiedFile(path, file)).rejects.toThrow(altered)
  })
})
