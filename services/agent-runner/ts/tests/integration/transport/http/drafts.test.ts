import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DraftHeader, DraftIndex } from '../../../../src/core/contract/draft-store.js'
import { FileDraftStore } from '../../../../src/infrastructure/storage/file-draft-store.js'
import { draftRoutes } from '../../../../src/transport/http/route/drafts.js'

const url = '/api/sandbox/drafts'
function server(dir: string) {
  return Fastify().register(draftRoutes, { store: new FileDraftStore(dir), limit: 1024 })
}
let dir: string
let app: ReturnType<typeof server>
let header: DraftHeader
const list = async () => (await app.inject({ url })).json<DraftIndex>()
const put = (value: DraftHeader, previous: string | null = null, payload = Buffer.from([1, 0, 255])) =>
  app.inject({ url, method: 'PUT', payload, headers: {
    'content-type': 'application/octet-stream',
    'x-draft-change': encodeURIComponent(JSON.stringify({ header: value, previous })),
  } })

describe('personal sandbox drafts', () => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'draft-test-'))
    app = server(dir)
    header = { space: (await list()).space, kind: 'office', path: '/工作/预算.xlsx', scope: 'workspace',
      revision: randomUUID(), base: '"etag"', mode: 'office', count: 1 }
  })
  afterEach(async () => {
    await app.close()
    await rm(dir, { force: true, recursive: true })
  })

  it('isolates unbound and per-session items and restores bytes after restart', async () => {
    for (const scope of ['workspace', 'claude:A', 'claude:B']) {
      expect((await put(scope === 'workspace' ? header : { ...header, scope, revision: randomUUID() })).statusCode).toBe(204)
    }
    await app.close()
    app = server(dir)
    const index = await list()
    expect(index.space).toBe(header.space)
    expect(index.entries).toHaveLength(3)
    expect(index.entries[0]).not.toHaveProperty('body')
    const res = await app.inject({ url: url + '/' + header.revision })
    expect(res.rawPayload).toEqual(Buffer.from([1, 0, 255]))
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('collects only unreferenced bodies after a crash', async () => {
    await put(header)
    await app.close()
    const orphan = join(dir, randomUUID())
    await writeFile(orphan, 'uncommitted body')
    await writeFile(join(dir, 'other'), 'unrelated')
    app = server(dir)
    expect((await list()).entries).toHaveLength(1)
    await expect(readFile(orphan)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(dir, 'other'), 'utf8')).toBe('unrelated')
    expect(await readFile(join(dir, header.revision))).toEqual(Buffer.from([1, 0, 255]))
  })

  it('does not block the index during an upload and keeps an open reader on its original bytes', async () => {
    const store = new FileDraftStore(dir)
    await put(header)
    const stream = await store.read(header.revision)
    if (!stream) throw Error('Missing draft')
    let unblock!: () => void
    const gate = new Promise<void>(resolve => { unblock = resolve })
    let started!: () => void
    const reading = new Promise<void>(resolve => { started = resolve })
    async function* chunks() {
      yield Buffer.from('first')
      started()
      await gate
      yield Buffer.from('last')
    }
    const next = { ...header, revision: randomUUID() }
    const write = store.write(next, header.revision, chunks())
    await reading
    try {
      expect((await list()).entries[0]?.revision).toBe(header.revision)
    } finally {
      unblock()
    }
    expect(await write).toBe(true)
    expect(await buffer(stream)).toEqual(Buffer.from([1, 0, 255]))
    expect((await app.inject({ url: url + '/' + next.revision })).body).toBe('firstlast')
    expect((await app.inject({ url })).json()).toMatchObject({ limit: 1024, usedBytes: 9 })
  })

  it('allows the Office envelope at the file limit and rejects an oversized payload without replacing it', async () => {
    const snapshot = Buffer.concat([Buffer.from([0, 0, 0, 2]), Buffer.from('{}'), Buffer.alloc(1024)])
    expect((await put(header, null, snapshot)).statusCode).toBe(204)
    const next = { ...header, revision: randomUUID() }
    expect((await put(next, header.revision, Buffer.concat([snapshot, Buffer.alloc(1)]))).statusCode).toBe(413)
    expect((await list()).entries[0]?.revision).toBe(header.revision)
  })

  it('serializes competing saves and ignores late deletes and stale retries', async () => {
    await put(header)
    expect((await put(header)).statusCode).toBe(204)
    const results = await Promise.all([1, 2].map(() => put({ ...header, revision: randomUUID() }, header.revision)))
    expect(results.map(r => r.statusCode).sort()).toEqual([204, 412])
    await app.inject({ method: 'DELETE', url: url + '/' + header.revision })
    const [latest] = (await list()).entries
    expect(latest?.revision).not.toBe(header.revision)
    await app.inject({ method: 'DELETE', url: url + '/' + String(latest?.revision) })
    expect((await put({ ...header, revision: randomUUID() }, header.revision)).statusCode).toBe(412)
    expect((await list()).entries).toHaveLength(0)
  })

  it('rejects foreign journals, hostile keys, cross-site requests and oversized bodies', async () => {
    expect((await put({ ...header, space: randomUUID() })).statusCode).toBe(412)
    expect((await put({ ...header, revision: '../index.json' })).statusCode).toBe(400)
    expect((await put({ ...header, count: -1 })).statusCode).toBe(400)
    expect((await app.inject({ url, headers: { 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403)
    expect((await put(header, null, Buffer.alloc(1025))).statusCode).toBe(413)
    expect((await list()).entries).toHaveLength(0)
  })
})
