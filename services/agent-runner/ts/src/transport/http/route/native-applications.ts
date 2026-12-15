import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { desktopSession, scopeOf } from '../../../core/plugin/application-control-tools.js'
import { streamMode } from '../../../core/contract/desktop-app.js'
import type { ComputerActivity } from '../../../harness/desktop-app/computer-activity.js'
import { state, type DesktopAppService } from '../../../harness/desktop-app/desktop-app-service.js'
import type { WebSocket } from 'ws'
import { allowsOrigin, relayDesktop } from '../../websocket/desktop-stream.js'

const base = '/api/sandbox/native-applications'
const params = z.strictObject({ id: z.uuid() })
const requestId = z.string().trim().min(1).max(100)
const scope = desktopSession.pick({ provider: true, sessionId: true })
const attachment = z.strictObject({ expectedEpoch: z.int().positive(), mode: streamMode })
const epoch = z.strictObject({ expectedEpoch: z.int().positive() })
const change = epoch.extend({ requestId, action: z.enum(['take', 'release', 'renew']) })
const checkpoint = epoch.extend({ requestId, publish: z.boolean() })
const close = epoch.extend({ requestId, discard: z.boolean() })

// A personal Runner is the trust domain. Bind native actions to a same-origin
// browser with a signed, path-scoped cookie, and control to a single tab.
export function registerNativeApplications(server: FastifyInstance, native: DesktopAppService, origins: readonly string[], computer?: ComputerActivity) {
  const secret = randomBytes(32)
  const sign = (value: string) => createHmac('sha256', secret).update(value).digest('hex')
  const principal = (request: FastifyRequest) => {
    const [, id, signature] = /(?:^|; *)priva_native=([a-f0-9-]{36})\.([a-f0-9]{64})(?:;|$)/u.exec(request.headers.cookie ?? '') ?? []
    if (!id || sign(id) !== signature) throw new Error('FORBIDDEN: Native browser session required')
    return id
  }
  const identity = (request: FastifyRequest) => ({ principal: principal(request), tab: z.uuid().parse(request.headers['x-priva-tab']) })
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
  const sockets = new Set<WebSocket>()
  server.get(base + '/events', { websocket: true, preValidation: (request, _reply, next) => { principal(request); next() } }, socket => {
    sockets.add(socket)
    const timer = setTimeout(() => socket.close(1008, 'Session required'), 8000)
    let unsubscribe: (() => void) | undefined
    socket.once('close', () => { clearTimeout(timer); sockets.delete(socket); unsubscribe?.() })
    socket.once('message', (bytes, binary) => {
      clearTimeout(timer)
      if (binary || !Buffer.isBuffer(bytes) || bytes.length > 4096) return socket.close(1008)
      try {
        const session = scope.partial({ sessionId: true }).parse(JSON.parse(bytes.toString('utf8')))
        const prefix = session.provider + ':'
        const selected = session.sessionId ? prefix + session.sessionId : undefined
        const sessionId = (key?: string) => key?.startsWith(prefix) ? key.slice(prefix.length) : undefined
        // Only the selected conversation receives application metadata. The
        // sidebar needs at most two session IDs, never a ticket or file name.
        const send = () => {
          if (socket.readyState !== socket.OPEN) return
          const app = native.active
          socket.send(JSON.stringify({
            app: selected && app?.scope === selected ? state(app) : null,
            streams: { application: sessionId(app?.scope), computer: sessionId(computer?.scope) },
          }))
        }
        const offApp = native.subscribe(send)
        const offComputer = computer?.subscribe(send)
        unsubscribe = () => { offApp(); offComputer?.() }
      } catch { socket.close(1008, 'Invalid session') }
    })
  })
  server.addHook('preClose', next => { for (const socket of sockets) socket.close(1001); next() })
  server.post(path + '/claim', async request => {
    const { id } = params.parse(request.params)
    return await native.observe(() => native.claim(id, scopeOf(scope.parse(request.body)), identity(request)))
  })
  server.get(path, async request => await native.observe(() => native.status(params.parse(request.params).id, identity(request))))
  server.post(path + '/attachments', async request => {
    const { id } = params.parse(request.params)
    const { expectedEpoch, mode } = attachment.parse(request.body)
    return await native.observe(() => native.ticket(id, identity(request), expectedEpoch, mode))
  })
  for (const [method, url, schema] of [['POST', path + '/control', change], ['POST', path + '/checkpoints', checkpoint], ['DELETE', path, close]] as const) {
    server.route({ method, url, handler: async request => {
      const args = schema.parse(request.body)
      const { id } = params.parse(request.params)
      const browser = identity(request)
      const action = 'action' in args ? args.action : 'discard' in args ? args.discard ? 'discard' : 'close' : args.publish ? 'save' : 'checkpoint'
      return await native.once(browser, args.requestId, JSON.stringify([id, args]), async () => await native.control(id, browser, args.expectedEpoch, action),
        action === 'take' ? { id, epoch: args.expectedEpoch } : undefined)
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
  return identity
}
