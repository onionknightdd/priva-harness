import type { FastifyPluginCallback } from 'fastify'
import { z } from 'zod'
import type { CreativityEngine } from '../../../core/contract/creativity-3d.js'
import type { DesktopWorker } from '../../../core/contract/desktop-app.js'
import { desktopSession, desktopTools } from '../../../core/plugin/application-control-tools.js'
import { errorMessage } from '../../../core/util/errors.js'
import { CreativityService } from '../../../harness/creativity-3d/creativity-service.js'
import type { ComputerActivity } from '../../../harness/desktop-app/computer-activity.js'
import { DesktopAppService } from '../../../harness/desktop-app/desktop-app-service.js'
import { DesktopTools } from '../../../harness/desktop-app/tools.js'
import type { SessionService } from '../../../harness/session/session-service.js'
import { registerCreativity } from './creativity-3d.js'
import { registerNativeApplications } from './native-applications.js'

const call = z.strictObject({ session: desktopSession, name: z.enum(Object.keys(desktopTools) as (keyof typeof desktopTools)[]), args: z.unknown() })

export const desktopRoutes: FastifyPluginCallback<{
  worker?: DesktopWorker & CreativityEngine
  sessions?: SessionService
  computerActivity?: ComputerActivity
  computerPreview?: boolean
  allowedOrigins: readonly string[]
}> = (server, { worker, sessions, allowedOrigins, computerActivity, computerPreview }, done) => {
  const desktop = new DesktopAppService(worker)
  const creativity = new CreativityService(worker, desktop)
  const tools = new DesktopTools(desktop, worker, (session, input) => creativity.launch(session, input), computerActivity)
  if (sessions) {
    sessions.resources.creativity = creativity
    sessions.resources.desktop = desktop
    if (computerActivity) sessions.resources.computer = computerActivity
  }
  server.setErrorHandler((error, _request, reply) => {
    const detail = errorMessage(error)
    const status = detail.includes('FORBIDDEN') ? 403 : /VERSION_CONFLICT|CONTROL_HELD/u.test(detail) ? 409
      : detail.includes('NOT_FOUND') ? 404 : detail.includes('OFFLINE') ? 503 : detail.includes('BUSY') ? 429 : 400
    void reply.code(status).send({ detail })
  })
  server.post('/api/sandbox/application-control/call', async request => {
    if (request.headers.origin || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.raw.socket.remoteAddress ?? '')) {
      throw new Error('FORBIDDEN: Expected a local MCP connection')
    }
    const { session, name, args } = call.parse(request.body)
    return await tools.call(session, name, args)
  })
  // Local CUA can be active even on hosts without a read-only desktop endpoint.
  const browser = registerNativeApplications(server, desktop, allowedOrigins, computerPreview ? computerActivity : undefined)
  registerCreativity(server, creativity, sessions, allowedOrigins, browser)
  server.addHook('preClose', async () => {
    computerActivity?.close()
    await creativity.close()
    await desktop.close()
  })
  done()
}
