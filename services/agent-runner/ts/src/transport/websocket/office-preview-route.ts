import type { FastifyPluginCallback } from 'fastify'
import type { UserFileSystem } from '../../core/contract/user-file-system.js'
import { UserFileError } from '../../core/resource/user-file.js'
import { downloadFileSchema } from '../http/schema/user-file-schema.js'

// Follow the path across atomic replacements, including workspaces mounted
// from a host that doesn't propagate filesystem notifications to the Runner.
export const officePreviewRoute: FastifyPluginCallback<{ fileSystem: UserFileSystem }> = (server, { fileSystem }, done) => {
  server.get<{ Querystring: { path: string } }>('/api/sandbox/files/office-stream',
    { websocket: true, schema: downloadFileSchema }, (socket, request) => {
      let timer: NodeJS.Timeout | undefined
      let sent: string | undefined
      const check = async () => {
        const { revision, size } = await fileSystem.inspectOfficeFile(request.query.path)
        if (socket.readyState !== socket.OPEN) return
        if (revision !== sent) {
          socket.send(JSON.stringify({ revision, size }))
          sent = revision
        }
        timer = setTimeout(poll, 750)
      }
      const poll = () => {
        void check().catch((error: unknown) => {
          if (socket.readyState !== socket.OPEN) return
          if (error instanceof UserFileError && ['access-denied', 'unsupported-format', 'invalid-request'].includes(error.kind)) {
            socket.close(1008, 'Invalid Office preview path')
            return
          }
          if (!(error instanceof UserFileError && error.kind === 'file-not-found')) {
            request.log.error({ err: error }, 'Office revision check failed')
          }
          socket.close(1011, 'Office file unavailable')
        })
      }
      socket.on('close', () => clearTimeout(timer))
      socket.on('message', () => socket.close(1008, 'Read-only subscription'))
      poll()
    })
  done()
}
