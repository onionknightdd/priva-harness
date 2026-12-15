import { createConnection } from 'node:net'

import type { FastifyPluginCallback } from 'fastify'
import { allowsOrigin, relayDesktop } from './desktop-stream.js'
import type { ComputerActivity } from '../../harness/desktop-app/computer-activity.js'
import type { ComputerConfig } from '../../computer-config.js'

export const computerRoutes: FastifyPluginCallback<{ computer?: ComputerConfig; computerActivity?: ComputerActivity }> = (
  fastify, { computer, computerActivity }, done,
) => {
  const connections = new Set<() => void>()
  fastify.get('/api/sandbox/computer', async (_request, reply) => {
    void reply.header('Cache-Control', 'no-store')
    return { available: computer !== undefined }
  })
  // A missing thumbnail service must never select the interactive port.
  for (const mode of ['stream', 'preview'] as const) {
    const port = mode === 'preview' ? computer?.previewPort : computer?.port
    fastify.get('/api/sandbox/computer/' + mode, {
      websocket: true,
      preValidation: async (request, reply) => {
        if (!computer || !port) {
          void reply.code(503).send({ detail: 'The computer desktop is not configured' })
        } else if (!allowsOrigin(request, computer.allowedOrigins)) {
          void reply.code(403).send({ detail: 'The computer stream requires an allowed Origin' })
        } else if (request.raw.url?.includes('?')) {
          void reply.code(400).send({ detail: 'The computer stream does not accept query parameters' })
        }
      },
    }, (socket, request) => {
      if (!computer || !port) { socket.close(1011, 'Desktop not configured'); return }
      const leave = computerActivity?.view()
      const stop = relayDesktop(socket, createConnection({ host: computer.host, port }), request.log, () => {
        connections.delete(stop)
        leave?.()
      })
      connections.add(stop)
    })
  }
  fastify.addHook('preClose', (next) => {
    for (const stop of connections) stop()
    next()
  })
  done()
}
