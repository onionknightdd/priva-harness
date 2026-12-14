import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { creativityWorkspace, writeFields } from '../../../core/plugin/creativity-3d-tools.js'
import type { CreativityService } from '../../../harness/creativity-3d/creativity-service.js'
import { allowsOrigin, relayDesktop } from '../../websocket/desktop-stream.js'

const base = '/api/sandbox/native-applications'
const params = z.strictObject({ id: z.uuid() })
const open = z.strictObject({ session: creativityWorkspace, ...writeFields, draftId: z.uuid().optional(),
  sourceId: z.uuid(), app: z.enum(['blender', 'freecad']) })
const epoch = z.strictObject({ expectedEpoch: z.int().positive() })
const change = epoch.extend({ requestId: writeFields.requestId, action: z.enum(['take', 'release', 'renew']) })
const checkpoint = epoch.extend({ requestId: writeFields.requestId, publish: z.boolean() })
const close = epoch.extend({ requestId: writeFields.requestId, discard: z.boolean() })

// A personal Runner is the trust domain. Bind native actions to a same-origin
// browser with a signed, path-scoped cookie, and control to a single tab.
export function registerNativeApplications(server: FastifyInstance, service: CreativityService, origins: readonly string[]) {
  const secret = randomBytes(32)
  const sign = (value: string) => createHmac('sha256', secret).update(value).digest('hex')
  const principal = (request: FastifyRequest) => {
    const [, id, signature] = /(?:^|; *)priva_native=([a-f0-9-]{36})\.([a-f0-9]{64})(?:;|$)/u.exec(request.headers.cookie ?? '') ?? []
    if (!id || sign(id) !== signature) throw new Error('FORBIDDEN: Native browser session required')
    return id
  }
  const identity = (request: FastifyRequest) => ({ principal: principal(request), tab: z.uuid().parse(request.headers['x-priva-tab']) })
  const native = service.native
  const permits = new WeakMap<FastifyRequest, ReturnType<typeof native.consume>>()
  const path = base + '/sessions/:id'

  server.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith(base)) return
    void reply.header('Cache-Control', 'no-store')
    if (request.url.includes('?') || (request.method !== 'GET' || request.headers.upgrade || request.headers.origin) && !allowsOrigin(request, origins)) {
      void reply.code(403).send({ detail: 'An allowed application origin without query parameters is required' })
    }
  })
  server.post(base + '/browser', async (request, reply) => {
    let id: string
    try { id = principal(request) } catch {
      id = randomUUID()
      void reply.header('Set-Cookie', 'priva_native=' + id + '.' + sign(id) + '; HttpOnly; SameSite=Strict; Path=' + base
        + (request.headers.origin?.startsWith('https:') ? '; Secure' : ''))
    }
    return { ready: true }
  })
  server.post(base + '/sessions', async request => {
    const args = open.parse(request.body)
    const browser = identity(request)
    return await service.open(args.session, args, browser)
  })
  server.get(path, async request => await native.observe(() => native.status(params.parse(request.params).id, identity(request))))
  server.post(path + '/attachments', async request => {
    const { id } = params.parse(request.params)
    const { expectedEpoch } = epoch.parse(request.body)
    return await native.observe(() => native.ticket(id, identity(request), expectedEpoch))
  })
  for (const [method, url, schema] of [['POST', path + '/control', change], ['POST', path + '/checkpoints', checkpoint], ['DELETE', path, close]] as const) {
    server.route({ method, url, handler: async request => {
      const args = schema.parse(request.body)
      const { id } = params.parse(request.params)
      const browser = identity(request)
      const action = 'action' in args ? args.action : 'discard' in args ? args.discard ? 'discard' : 'close' : args.publish ? 'save' : 'checkpoint'
      return await native.once(browser, args.requestId, JSON.stringify([id, args]), async () => await native.control(id, browser, args.expectedEpoch, action))
    } })
  }
  server.get(path + '/stream', {
    websocket: true,
    preValidation: (request, _reply, next) => {
      const { id } = params.parse(request.params)
      const token = z.string().regex(/^priva\.[a-f0-9]{64}$/u).parse(request.headers['sec-websocket-protocol'])
      permits.set(request, native.consume(id, principal(request), token))
      next()
    },
  }, (socket, request) => {
    const attach = permits.get(request)
    permits.delete(request)
    if (!attach?.((upstream, closed) => relayDesktop(socket, upstream, request.log, closed))) socket.close(1008, 'Attachment expired')
  })
}
