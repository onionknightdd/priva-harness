import type { FastifyPluginCallback } from 'fastify'
import type { WebSocket, RawData } from 'ws'
import { z } from 'zod'
import { importByteLimit, max3MFBytes, type CreativityEngine } from '../../../core/contract/creativity-3d.js'
import { creativitySession, creativityToolName, creativityTools, creativityWorkspace, importFields } from '../../../core/plugin/creativity-3d-tools.js'
import { errorMessage } from '../../../core/util/errors.js'
import { CreativityService, storeFor } from '../../../harness/creativity-3d/creativity-service.js'
import { state } from '../../../harness/native-application/native-application.js'
import type { SessionService } from '../../../harness/session/session-service.js'
import { allowsOrigin } from '../../websocket/desktop-stream.js'
import { sendFile } from '../send-file.js'
import { registerNativeApplications } from './native-applications.js'

function decode(bytes: RawData) {
  return (Array.isArray(bytes) ? Buffer.concat(bytes) : Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)).toString('utf8')
}

const endpoint = '/api/sandbox/creativity-3d'
const call = z.strictObject({ session: creativityWorkspace, name: creativityToolName, args: z.unknown(),
  source: z.literal('mcp').optional(), background: z.boolean().optional() })
const assetQuery = z.object({ projectId: z.uuid(), versionId: z.uuid(), draftId: z.uuid().optional(), kind: z.enum(['source', 'preview', 'output']),
  download: z.literal('1').optional() }).catchall(z.string())
const project = z.strictObject({ session: creativityWorkspace, projectId: z.uuid() })
const upload = z.strictObject({ session: creativityWorkspace, args: z.strictObject(importFields) })

export const creativityRoutes: FastifyPluginCallback<{ worker?: CreativityEngine; sessions?: SessionService; allowedOrigins: readonly string[] }> =
(server, { worker, sessions, allowedOrigins }, done) => {
  const service = new CreativityService(worker)
  if (sessions) sessions.resources.creativity = service
  const sockets = new Set<WebSocket>()
  server.setErrorHandler((error, _request, reply) => {
    const detail = errorMessage(error)
    const status = detail.includes('FORBIDDEN') ? 403 : /VERSION_CONFLICT|CONTROL_HELD/u.test(detail) ? 409
      : detail.includes('NOT_FOUND') ? 404 : detail.includes('OFFLINE') ? 503 : detail.includes('BUSY') ? 429 : 400
    void reply.code(status).send({ detail })
  })
  server.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith(endpoint)) return
    if (request.headers.origin && !allowsOrigin(request, allowedOrigins)) {
      void reply.code(403).send({ detail: 'Expected workspace Origin' })
    }
  })
  registerNativeApplications(server, service, allowedOrigins)
  server.post(endpoint + '/call', async request => {
    const { name, args, session, source, background } = call.parse(request.body)
    if (!source) return await service.call(session, name, args, background === undefined ? {} : { background })
    const bound = creativitySession.parse(session)
    const data = creativityTools[name].schema.parse(args)
    const references = await sessions?.creativityReferences({ provider: bound.provider, id: bound.sessionId }) ?? []
    const id = 'projectId' in data ? data.projectId : undefined
    const ref = id && references.find(item => item.projectId === id)
    const target = ref ? { provider: 'standalone' as const, cwd: ref.directory } : bound
    const result = await service.call(target, name, data, { actor: 'agent', sourceRoot: bound.cwd })
    return name === 'get_project' && !id ? { ...result, references } : result
  })
  server.post(endpoint + '/references', async request => {
    const session = creativitySession.parse(request.body)
    return { references: await sessions?.creativityReferences({ provider: session.provider, id: session.sessionId }) ?? [] }
  })
  server.post(endpoint + '/import', async request => {
    const parts = request.parts({ limits: { fileSize: max3MFBytes + 1, files: 1, fields: 1 } })
    const first = await parts.next()
    const metadata = first.done ? undefined : first.value
    if (metadata?.type !== 'field' || metadata.fieldname !== 'metadata' || typeof metadata.value !== 'string') {
      if (metadata?.type === 'file') metadata.file.resume()
      throw new Error('Provide project metadata before the file')
    }
    const { session, args } = upload.parse(JSON.parse(metadata.value))
    const second = await parts.next()
    if (second.done || second.value.type !== 'file') throw new Error('Expected a 3D file')
    const file = second.value
    const stored = await service.receive(session, file.file, Number(request.headers['content-length']), importByteLimit(file.filename, args.target))
      .catch((error: unknown) => { file.file.resume(); throw error })
    try {
      if (!(await parts.next()).done || !request.raw.readableEnded) throw new Error('Expected a single complete 3D file')
      return await service.call(session, 'import_asset', { ...args, sourcePath: file.filename }, { background: true, upload: stored })
    } finally { if (!stored.claimed) await stored.dispose() }
  })
  server.get(endpoint + '/assets/:id', async (request, reply) => {
    const { id } = z.strictObject({ id: z.uuid() }).parse(request.params)
    const { projectId, versionId, kind, draftId, download, ...session } = assetQuery.parse(request.query)
    const item = await service.asset(creativityWorkspace.parse(session), projectId, id, kind, versionId, draftId)
    try {
      if (download) void reply.header('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(item.name))
      return await sendFile(request, reply, item)
    } finally { await item.handle.close() }
  })
  server.get(endpoint + '/events', { websocket: true, preValidation: async (request, reply) => {
    if (!allowsOrigin(request, allowedOrigins) || request.raw.url?.includes('?')) void reply.code(403).send({ detail: 'Expected workspace Origin' })
  } }, (socket) => {
    sockets.add(socket)
    let view: ReturnType<typeof service.events.attach> | undefined
    const timer = setTimeout(() => socket.close(1008, 'Project required'), 8000)
    socket.once('close', () => { clearTimeout(timer); sockets.delete(socket); view?.close() })
    socket.once('message', (bytes, binary) => {
      if (binary) { socket.close(1003); return }
      void (async () => {
        const input = project.parse(JSON.parse(decode(bytes)))
        const store = await storeFor(input.session, input.projectId)
        const revision = service.events.revision
        const current = await store.read()
        if (socket.readyState !== socket.OPEN) return
        clearTimeout(timer)
        // A publish during the read creates a gap. Omit the hint in that case
        // so the new subscriber reconciles after it is registered.
        const app = service.native.current(store)
        const snapshot = revision === service.events.revision ? { versionId: current.head.id, draftId: current.draft?.id,
          outputs: current.outputs.length, lastOutput: current.outputs.at(-1)?.id, native: app && state(app) } : undefined
        view = service.events.attach(store.directory, data => { if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(data)) }, snapshot)
        socket.on('message', (frame, isBinary) => {
          if (isBinary) { socket.close(1003); return }
          try { view?.receive(decode(frame)) } catch { socket.close(1008, 'Invalid viewport response') }
        })
      })().catch(() => socket.close(1008, 'Project unavailable'))
    })
  })
  server.addHook('preClose', async () => {
    for (const socket of sockets) socket.close(1001)
    await service.close()
  })
  done()
}
