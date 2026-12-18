import { sendFile } from '../send-file.js'

import type { FastifyPluginCallback } from 'fastify'

import type {
  PendingUserFileUpload,
  UserFileSystem,
} from '../../../core/contract/user-file-system.js'
import { UserFileError } from '../../../core/resource/user-file.js'
import {
  createDirectorySchema,
  deletePathSchema,
  downloadFileSchema,
  filesExistSchema,
  listDirectorySchema,
  previewFileSchema,
  uploadFileSchema,
} from '../schema/user-file-schema.js'

const FILE_ROUTE_PREFIX = '/api/sandbox/files'
const MAX_MULTIPART_FIELDS = 16

interface PathQuery {
  readonly path: string
}

interface ListDirectoryQuery {
  readonly path?: string
}

interface CreateDirectoryBody {
  readonly directory: string
  readonly name: string
}

interface FilesExistBody {
  readonly paths: readonly string[]
}

export interface UserFileRoutesOptions {
  readonly fileSystem: UserFileSystem
}

export const userFileRoutes: FastifyPluginCallback<UserFileRoutesOptions> = (
  fastify,
  options,
  done,
) => {
  const { fileSystem } = options

  fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: fileSystem.maxUploadBytes },
    (_request, body, callback) => callback(null, body))

  fastify.head<{ Querystring: PathQuery }>(
    `${FILE_ROUTE_PREFIX}/content`,
    { schema: downloadFileSchema },
    async (request, reply) => {
      const revision = await fileSystem.officeRevision(request.query.path)
      return await reply.header('ETag', `"${revision}"`).header('Cache-Control', 'no-store').send()
    },
  )

  fastify.get<{ Querystring: PathQuery }>(
    `${FILE_ROUTE_PREFIX}/content`,
    { schema: downloadFileSchema, exposeHeadRoute: false },
    async (request, reply) => {
      const { content, revision } = await fileSystem.readOfficeFile(request.query.path)
      return await reply.header('ETag', `"${revision}"`).header('Cache-Control', 'no-store')
        .header('X-Content-Type-Options', 'nosniff').type('application/octet-stream').send(content)
    },
  )

  fastify.put<{ Querystring: PathQuery; Body: unknown }>(
    `${FILE_ROUTE_PREFIX}/content`,
    { schema: downloadFileSchema, bodyLimit: fileSystem.maxUploadBytes },
    async (request, reply) => {
      const expected = request.headers['if-match']
      if (expected === undefined) return await reply.code(428).send({ detail: 'If-Match is required to save' })
      if (typeof expected !== 'string' || !/^"[a-f0-9]{64}"$/u.test(expected)) {
        return await reply.code(412).send({ detail: 'Expected the strong ETag returned when opening the file' })
      }
      if (!Buffer.isBuffer(request.body)) return await reply.code(415).send({ detail: 'Expected application/octet-stream' })
      const revision = await fileSystem.replaceOfficeFile(request.query.path, request.body, expected.slice(1, -1))
      return await reply.header('ETag', `"${revision}"`).code(204).send()
    },
  )

  fastify.get<{ Querystring: ListDirectoryQuery }>(
    `${FILE_ROUTE_PREFIX}/list`,
    { schema: listDirectorySchema },
    async (request) => await fileSystem.listDirectory(
      request.query.path ?? fileSystem.initialDirectory,
    ),
  )

  fastify.delete<{ Querystring: PathQuery }>(
    FILE_ROUTE_PREFIX,
    { schema: deletePathSchema },
    async (request) => await fileSystem.deletePath(request.query.path),
  )

  fastify.post<{ Body: CreateDirectoryBody }>(
    `${FILE_ROUTE_PREFIX}/mkdir`,
    { schema: createDirectorySchema },
    async (request, reply) => {
      const result = await fileSystem.createDirectory(
        request.body.directory,
        request.body.name,
      )
      return await reply.code(201).send(result)
    },
  )

  fastify.get<{ Querystring: PathQuery & { officeRevision?: string } }>(
    `${FILE_ROUTE_PREFIX}/download`,
    { schema: downloadFileSchema },
    async (request, reply) => {
      const { path, officeRevision } = request.query
      const download = officeRevision === undefined
        ? await fileSystem.inspectFile(path)
        : await fileSystem.inspectOfficeFile(path)
      if (officeRevision !== undefined && officeRevision !== download.revision) {
        return await reply.code(412).send({ detail: 'The Office preview has changed. Check the latest revision.' })
      }
      void reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeRfc5987(download.name)}`)
      return await sendFile(request, reply, download)
    },
  )

  fastify.get<{ Querystring: PathQuery }>(
    `${FILE_ROUTE_PREFIX}/preview`,
    { schema: previewFileSchema },
    async (request) => {
      const preview = await fileSystem.previewFile(request.query.path)
      return {
        path: preview.path,
        name: preview.name,
        mime_type: preview.mimeType,
        size: preview.size,
        revision: preview.revision,
        content: preview.content,
        is_binary: preview.isBinary,
        preview_url: preview.previewUrl,
        preview_error: preview.previewError,
      }
    },
  )

  // Transcripts reference many files at once; one round trip replaces a
  // preview request per link.
  fastify.post<{ Body: FilesExistBody }>(
    `${FILE_ROUTE_PREFIX}/exists`,
    { schema: filesExistSchema },
    async (request) => ({
      exists: await fileSystem.filesExist(request.body.paths),
    }),
  )

  fastify.post(
    `${FILE_ROUTE_PREFIX}/upload`,
    { schema: uploadFileSchema },
    async (request) => {
      let pendingUpload: PendingUserFileUpload | undefined
      let directory: string | undefined
      let purpose: 'attachment' | undefined
      let foundFile = false

      try {
        const parts = request.parts({
          limits: {
            fieldSize: 16 * 1024,
            fields: MAX_MULTIPART_FIELDS,
            fileSize: fileSystem.maxUploadBytes,
            files: 1,
            parts: MAX_MULTIPART_FIELDS + 1,
          },
        })

        for await (const part of parts) {
          if (part.type === 'file') {
            if (part.fieldname !== 'file') {
              for await (const chunk of part.file) {
                // Consume unexpected file fields so the multipart parser can finish.
                void chunk
              }
              continue
            }

            foundFile = true
            pendingUpload = await fileSystem.beginUpload(part.filename || 'upload')
            await pendingUpload.write(part.file)
            if (part.file.truncated) {
              throw uploadTooLarge(fileSystem.maxUploadBytes)
            }
          } else if (part.fieldname === 'directory') {
            directory = String(part.value)
          } else if (part.fieldname === 'purpose') {
            if (part.value !== 'attachment') {
              throw new UserFileError('invalid-request', 'Upload purpose must be attachment')
            }
            purpose = 'attachment'
          }
        }

        if (!foundFile || pendingUpload === undefined) {
          throw new UserFileError('missing-field', 'file field required')
        }
        if (directory === undefined || directory === '') {
          throw new UserFileError('missing-field', 'directory field required')
        }

        return await pendingUpload.commit(directory, purpose)
      } catch (error) {
        if (isMultipartFileTooLarge(error)) {
          throw uploadTooLarge(fileSystem.maxUploadBytes)
        }
        throw error
      } finally {
        await pendingUpload?.abort()
      }
    },
  )

  done()
}

function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/gu, (character) =>
    `%${character.codePointAt(0)?.toString(16).toUpperCase() ?? ''}`,
  )
}

function isMultipartFileTooLarge(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === 'FST_REQ_FILE_TOO_LARGE'
}

function uploadTooLarge(maxUploadBytes: number): UserFileError {
  const mebibyte = 1024 * 1024
  const limit = maxUploadBytes % mebibyte === 0
    ? `${maxUploadBytes / mebibyte}MB`
    : `${maxUploadBytes} byte${maxUploadBytes === 1 ? '' : 's'}`
  return new UserFileError(
    'upload-too-large',
    `File exceeds the ${limit} upload limit`,
  )
}
