import { randomUUID } from 'node:crypto'
import { link, mkdir, open, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

import { draftHeader, type DraftHeader, type DraftIndex, type DraftStore } from '../../core/contract/draft-store.js'
import { hasErrorCode } from '../../core/util/errors.js'
import { removeIfPresent, withExclusiveFileLock, writePrivateFileAtomically } from './private-file.js'

const indexSchema = z.strictObject({
  space: z.uuid(),
  entries: z.array(draftHeader.extend({ updated: z.number(), bytes: z.int().nonnegative().optional() })),
})

// The index is atomically replaced. Check its identity under the process lock
// so a second Runner's commit invalidates the cache without re-reading every entry.
async function indexVersion(path: string) {
  const { dev, ino, ctimeNs, mtimeNs, size } = await stat(path, { bigint: true })
  return [dev, ino, ctimeNs, mtimeNs, size].join(':')
}

// The index is the commit point. Bodies are immutable and never addressed by
// a workspace path. A sidebar refresh does not read any document contents.
export class FileDraftStore implements DraftStore {
  private checkedBodies = false
  private cache?: { version: string; index: DraftIndex }
  constructor(private readonly dir: string) {}

  private async locked<T>(run: (index: DraftIndex, commit: () => Promise<void>) => Promise<T>): Promise<T> {
    return withExclusiveFileLock(join(this.dir, '.lock'), { waitMs: 15_000, staleMs: 120_000 }, async () => {
      const path = join(this.dir, 'index.json')
      let index: DraftIndex
      const commit = async () => {
        await writePrivateFileAtomically(path, JSON.stringify(index))
        this.cache = { version: await indexVersion(path), index }
      }
      try {
        const version = await indexVersion(path)
        if (this.cache?.version !== version) {
          this.cache = { version, index: indexSchema.parse(JSON.parse(await readFile(path, 'utf8'))) }
        }
        // Readers and a failed commit must never see a mutated cached index.
        index = { ...this.cache.index }
      } catch (error) {
        if (!hasErrorCode(error, 'ENOENT')) throw error
        index = { space: randomUUID(), entries: [] }
        await commit()
      }
      // A kill between writing the new body and retiring the old one may
      // leave a private copy. Only the atomic index determines ownership.
      if (!this.checkedBodies) {
        const live = new Set(index.entries.map(entry => entry.revision))
        for (const name of await readdir(this.dir)) {
          if (!live.has(name) && z.uuid().safeParse(name).success) await removeIfPresent(join(this.dir, name))
          if (/^\.upload-[\da-f-]{36}$/.test(name)) {
            const file = join(this.dir, name)
            const info = await stat(file).catch((error: unknown) => {
              if (!hasErrorCode(error, 'ENOENT')) throw error
            })
            if (info && Date.now() - info.mtimeMs > 86_400_000) await removeIfPresent(file)
          }
        }
        this.checkedBodies = true
      }
      try {
        return await run(index, commit)
      } catch (error) {
        this.checkedBodies = false
        throw error
      }
    })
  }

  list() {
    return this.locked(index => Promise.resolve(index))
  }

  read(revision: string) {
    return this.locked(async index => {
      if (!index.entries.some(entry => entry.revision === revision)) return undefined
      // Pin this version before releasing the lock. Replacement can safely unlink it.
      return (await open(join(this.dir, revision), 'r')).createReadStream()
    })
  }

  async write(header: DraftHeader, previous: string | null, bytes: Buffer | AsyncIterable<Uint8Array>) {
    const body = join(this.dir, z.uuid().parse(header.revision))
    const temporary = join(this.dir, `.upload-${randomUUID()}`)
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    try {
      // Never hold the sandbox index lock while waiting on an upload or a body fsync.
      await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600, flush: true })
      const { size } = await stat(temporary)
      return await this.locked(async (index, commit) => {
        if (index.space !== header.space) return false
        const current = index.entries.find(entry =>
          entry.scope === header.scope && entry.kind === header.kind && entry.path === header.path)
        if (current?.revision === header.revision) return true
        if ((current?.revision ?? null) !== previous || index.entries.some(entry => entry.revision === header.revision)) return false
        await link(temporary, body)
        index.entries = index.entries.filter(entry => entry !== current)
        index.entries.push({ ...header, updated: Date.now(), bytes: size })
        await commit()
        if (current) await removeIfPresent(join(this.dir, current.revision))
        return true
      })
    } finally {
      await removeIfPresent(temporary)
    }
  }

  async remove(revision: string) {
    await this.locked(async (index, commit) => {
      if (!index.entries.some(entry => entry.revision === revision)) return
      index.entries = index.entries.filter(entry => entry.revision !== revision)
      await commit()
      await removeIfPresent(join(this.dir, revision))
    })
  }
}
