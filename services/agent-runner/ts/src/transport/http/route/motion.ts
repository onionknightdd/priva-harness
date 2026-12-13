import type { SessionService } from '../../../harness/session/session-service.js'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyPluginCallback } from 'fastify'
import { z } from 'zod'
import { motionSession, motionWorkspace, motionToolName, motionTools } from '../../../core/plugin/motion-tools.js'
import { errorMessage } from '../../../core/util/errors.js'
import type { MotionRuntime } from '../../../core/contract/motion.js'
import { MotionService } from '../../../harness/motion/motion-service.js'
import { motionProjectExists } from '../../../harness/motion/workspace.js'
import { sendFile } from '../send-file.js'

const call = z.strictObject({ session: motionWorkspace, name: motionToolName, args: z.unknown(), source: z.literal('mcp').optional() })
const seat = z.strictObject({ session: motionWorkspace, key: z.uuid(), saving: z.boolean(), release: z.boolean() })
const open = z.strictObject({ session: motionWorkspace, projectId: z.uuid() })
const projectAction = open.extend({ key: z.uuid(), expectedTitle: z.string().min(1).max(100) })
const renameProject = projectAction.extend({ title: motionTools.create_project.schema.shape.title })
const deleteProject = projectAction.extend({ confirmed: z.literal(true) })
const output = z.object({ projectId: z.uuid(), jobId: z.uuid(), download: z.literal('1').optional() }).catchall(z.string())

export const motionRoutes: FastifyPluginCallback<{ runtime: MotionRuntime; sessions?: SessionService }> = (server, { runtime, sessions }, done) => {
  const service = new MotionService(runtime)
  if (sessions) sessions.resources.motion = service
  server.get('/api/sandbox/motion/templates', async () => ({
    templates: JSON.parse(await readFile(new URL(import.meta.resolve('@priva/openmotion/templates')), 'utf8')) as unknown,
  }))
  server.post('/api/sandbox/motion/references', async request => {
    const { session } = z.strictObject({ session: motionSession }).parse(request.body)
    return { references: await sessions?.motionReferences({ provider: session.provider, id: session.sessionId }) ?? [] }
  })
  server.addHook('onClose', async () => await service.close())
  server.setErrorHandler((error, _request, reply) => {
    const detail = errorMessage(error)
    const status = /VERSION_CONFLICT|EXPORT_BUSY|INSPECTION_BUSY|STUDIO_SAVING/u.test(detail) ? 409
      : /NOT_FOUND|NOT_COMPLETED/u.test(detail) ? 404 : /not installed|process exited/u.test(detail) ? 503 : 400
    void reply.code(status).send({ detail })
  })
  server.get('/api/sandbox/motion/templates/:templateId/poster', async (request, reply) => {
    const { templateId } = motionTools.get_template.schema.parse(request.params)
    const path = fileURLToPath(import.meta.resolve('@priva/openmotion/posters/' + templateId))
    const info = await stat(path)
    return await sendFile(request, reply, { path, name: 'poster.jpg', mimeType: 'image/jpeg', size: info.size,
      modified: info.mtimeMs, revision: templateId + '-' + String(info.mtimeMs) })
  })
  server.post('/api/sandbox/motion/call', { bodyLimit: 10 * 1024 * 1024 }, async request => {
    const input = call.parse(request.body)
    if (input.source !== 'mcp') return await service.call(input.session, input.name, input.args)
    const session = motionSession.parse(input.session)
    const args = motionTools[input.name].schema.parse(input.args)
    const references = await sessions?.motionReferences({ provider: session.provider, id: session.sessionId }) ?? []
    const id = 'projectId' in args ? args.projectId : undefined
    const ref = id && references.find(item => item.projectId === id)
    const target = ref ? { provider: 'standalone' as const, cwd: ref.directory } : session
    const result = await service.call(target, input.name, args, 'mcp', session.cwd)
    return input.name === 'get_project' && !id && references.length ? { ...result, references } : result
  })
  server.post('/api/sandbox/motion/exists', async request => {
    const { session, projectId } = open.parse(request.body)
    return { exists: await motionProjectExists(session, projectId) }
  })
  server.post('/api/sandbox/motion/open', async request => {
    const { session, projectId } = open.parse(request.body)
    const origin = request.headers.origin
    if (!origin) throw new Error('An iframe parent origin is required')
    const project = await service.call(session, 'open_preview', { projectId })
    const worker = await service.worker(session)
    return { ...await service.gateway.open(worker, projectId, origin), project }
  })
  server.post('/api/sandbox/motion/seat', async request => {
    const input = seat.parse(request.body)
    await service.heartbeat(input.session, input.key, input.saving, input.release)
    return { ok: true }
  })
  // Destructive project management is bound to the workbench, outside the MCP allowlist.
  server.post('/api/sandbox/motion/rename', async request => {
    const { session, key, ...input } = renameProject.parse(request.body)
    return await service.manageProject(session, key, input)
  })
  server.post('/api/sandbox/motion/delete', async request => {
    const { session, key, ...input } = deleteProject.parse(request.body)
    return await service.manageProject(session, key, input)
  })
  server.get('/api/sandbox/motion/output', async (request, reply) => {
    const { jobId, projectId, download, ...session } = output.parse(request.query)
    const path = await service.output(motionWorkspace.parse(session), projectId, jobId)
    const info = await stat(path)
    if (download) void reply.header('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(basename(path)))
    return await sendFile(request, reply, { path, name: basename(path), mimeType: 'video/mp4', size: info.size, modified: info.mtimeMs, revision: jobId })
  })
  done()
}
