import { Readable } from 'node:stream'
import type { FastifyPluginCallback } from 'fastify'
import { z } from 'zod'
import { draftHeader, type DraftStore } from '../../../core/contract/draft-store.js'
import { hasErrorCode } from '../../../core/util/errors.js'

const url = '/api/sandbox/drafts'
const params = z.strictObject({ revision: z.uuid() })
const change = z.strictObject({ header: draftHeader, previous: z.uuid().nullable() })

// A snapshot also contains the editor position and possibly an unfinished cell.
const positionLimit = 64 * 1024

async function* limited(body: Readable, limit: number, office: boolean) {
  let size = 0
  let allowance = 0
  let prefix = Buffer.alloc(0)
  for await (const chunk of body.iterator({ destroyOnReturn: false })) {
    const bytes = chunk as Buffer
    if (office && prefix.length < 4) {
      prefix = Buffer.concat([prefix, bytes.subarray(0, 4 - prefix.length)])
      if (prefix.length === 4) {
        const length = prefix.readUInt32BE()
        if (length > 0 && length <= positionLimit) allowance = 4 + length
      }
    }
    size += bytes.length
    if (size > limit + allowance) throw Object.assign(new Error('Draft too large'), { statusCode: 413 })
    yield bytes
  }
  if (!size) throw Object.assign(new Error('Empty draft'), { statusCode: 400 })
}

export const draftRoutes: FastifyPluginCallback<{ store: DraftStore; limit: number }> = (app, { store, limit }, done) => {
  app.addContentTypeParser('application/octet-stream', (_request, body, callback) => callback(null, body))
  app.addHook('onRequest', (request, reply, done) => {
    void reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
    if (request.headers['sec-fetch-site'] === 'cross-site') {
      void reply.code(403).send()
      return
    }
    done()
  })
  app.get(url, async () => {
    const index = await store.list()
    const usedBytes = index.entries.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0)
    return { ...index, limit, usedBytes }
  })
  app.get(url + '/:revision', async (request, reply) => {
    const key = params.safeParse(request.params)
    if (!key.success) return reply.code(400).send()
    const body = await store.read(key.data.revision)
    if (!body) return reply.code(404).send()
    return reply.type('application/octet-stream').send(body)
  })
  app.put(url, async (request, reply) => {
    const raw = request.headers['x-draft-change']
    if (typeof raw !== 'string' || !(request.body instanceof Readable)) return reply.code(400).send()
    let metadata: unknown
    try {
      metadata = JSON.parse(decodeURIComponent(raw))
    } catch {
      return reply.code(400).send()
    }
    const parsed = change.safeParse(metadata)
    if (!parsed.success) return reply.code(400).send()
    const { header, previous } = parsed.data
    const office = header.kind === 'office'
    if (Number(request.headers['content-length']) > limit + (office ? 4 + positionLimit : 0)) return reply.code(413).send()
    try {
      const ok = await store.write(header, previous, limited(request.body, limit, office))
      return await reply.code(ok ? 204 : 412).send()
    } catch (error) {
      if (hasErrorCode(error, 'ENOSPC') || hasErrorCode(error, 'EDQUOT')) return reply.code(507).send()
      throw error
    }
  })
  app.delete(url + '/:revision', async (request, reply) => {
    const key = params.safeParse(request.params)
    if (!key.success) return reply.code(400).send()
    await store.remove(key.data.revision)
    return reply.code(204).send()
  })
  done()
}
