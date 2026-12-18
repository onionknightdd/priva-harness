import type { FastifyPluginCallback } from 'fastify'
import { z } from 'zod'
import { draftHeader, type DraftStore } from '../../../core/contract/draft-store.js'

const url = '/api/sandbox/drafts'
const params = z.strictObject({ revision: z.uuid() })
const change = z.strictObject({ header: draftHeader, previous: z.uuid().nullable() })

export const draftRoutes: FastifyPluginCallback<{ store: DraftStore; limit: number }> = (app, { store, limit }, done) => {
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: limit },
    (_request, body, callback) => callback(null, body))
  app.addHook('onRequest', (request, reply, done) => {
    void reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
    if (request.headers['sec-fetch-site'] === 'cross-site') {
      void reply.code(403).send()
      return
    }
    done()
  })
  app.get(url, async () => store.list())
  app.get(url + '/:revision', async (request, reply) => {
    const key = params.safeParse(request.params)
    if (!key.success) return reply.code(400).send()
    const body = await store.read(key.data.revision)
    if (!body) return reply.code(404).send()
    return reply.type('application/octet-stream').send(body)
  })
  app.put(url, { bodyLimit: limit }, async (request, reply) => {
    const raw = request.headers['x-draft-change']
    if (typeof raw !== 'string' || !Buffer.isBuffer(request.body) || !request.body.length) return reply.code(400).send()
    let metadata: unknown
    try {
      metadata = JSON.parse(decodeURIComponent(raw))
    } catch {
      return reply.code(400).send()
    }
    const parsed = change.safeParse(metadata)
    if (!parsed.success) return reply.code(400).send()
    const { header, previous } = parsed.data
    const ok = await store.write(header, previous, request.body)
    return reply.code(ok ? 204 : 412).send()
  })
  app.delete(url + '/:revision', async (request, reply) => {
    const key = params.safeParse(request.params)
    if (!key.success) return reply.code(400).send()
    await store.remove(key.data.revision)
    return reply.code(204).send()
  })
  done()
}
