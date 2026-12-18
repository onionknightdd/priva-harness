import { randomUUID } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

import { draftHeader, type DraftHeader, type DraftIndex, type DraftStore } from '../../core/contract/draft-store.js'
import { hasErrorCode } from '../../core/util/errors.js'
import { removeIfPresent, withExclusiveFileLock, writePrivateFileAtomically } from './private-file.js'

const indexSchema = z.strictObject({
  space: z.uuid(),
  entries: z.array(draftHeader.extend({ updated: z.number() })),
})

// The index is the commit point. Bodies are immutable and never addressed by
// a workspace path. A sidebar refresh does not read any document contents.
export class FileDraftStore implements DraftStore {
  private checkedBodies = false
  constructor(private readonly dir: string) {}

  private async locked<T>(run: (index: DraftIndex, commit: () => Promise<void>) => Promise<T>): Promise<T> {
    return withExclusiveFileLock(join(this.dir, '.lock'), { waitMs: 15_000, staleMs: 120_000 }, async () => {
      const path = join(this.dir, 'index.json')
      let index: DraftIndex
      const commit = async () => writePrivateFileAtomically(path, JSON.stringify(index))
      try {
        index = indexSchema.parse(JSON.parse(await readFile(path, 'utf8')))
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
      if (index.entries.some(entry => entry.revision === revision)) return readFile(join(this.dir, revision))
      return undefined
    })
  }

  write(header: DraftHeader, previous: string | null, bytes: Buffer) {
    return this.locked(async (index, commit) => {
      if (index.space !== header.space) return false
      const current = index.entries.find(entry =>
        entry.scope === header.scope && entry.kind === header.kind && entry.path === header.path)
      if (current?.revision === header.revision) return true
      if ((current?.revision ?? null) !== previous || index.entries.some(entry => entry.revision === header.revision)) return false
      const body = join(this.dir, z.uuid().parse(header.revision))
      await writeFile(body, bytes, { flag: 'wx', mode: 0o600, flush: true })
      index.entries = index.entries.filter(entry => entry !== current)
      index.entries.push({ ...header, updated: Date.now() })
      await commit()
      if (current) await removeIfPresent(join(this.dir, current.revision))
      return true
    })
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
