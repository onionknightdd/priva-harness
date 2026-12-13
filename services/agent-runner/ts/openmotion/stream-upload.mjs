import { createHash } from 'node:crypto'
import Busboy from '@fastify/busboy'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, rm, statfs } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

class UploadError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

// Consume the original Node request. The two upstream bodyLimit middlewares
// otherwise accumulate *all* chunks when Content-Length is missing.
async function stage(request, directory, maxBytes) {
  let parser
  try {
    parser = new Busboy({ headers: request.headers, limits: { files: 5000, fields: 0 } })
  } catch {
    throw new UploadError(400, 'Invalid multipart boundary')
  }
  const files = []
  const writes = []
  const pending = new Set()
  let writeError
  parser.on('filesLimit', () => parser.destroy(new UploadError(413, 'Too many project files')))
  parser.on('file', (_field, stream, name) => {
    if (!name || name.includes('\0') || name.includes('..')) { stream.resume(); return }
    // Use only a generated basename. FFprobe needs the original media extension.
    const path = join(directory, String(files.length) + extname(name))
    const file = { name, path, size: 0 }
    files.push(file)
    pending.add(stream)
    const output = createWriteStream(path, { flags: 'wx', mode: 0o600 })
    writes.push(pipeline(stream, output).then(() => {
      file.size = output.bytesWritten
    }, error => {
      writeError ??= error
      parser.destroy(error)
    }).finally(() => pending.delete(stream)))
  })
  async function* chunks() {
    let size = 0
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      if (size > maxBytes) throw new UploadError(413, 'Upload exceeds 500 MB')
      yield chunk
    }
  }
  try {
    await pipeline(chunks(), parser)
    await Promise.all(writes)
    if (writeError) throw writeError
    if (!files.length) throw new UploadError(400, 'Expected a file')
    return files
  } catch (error) {
    for (const stream of pending) stream.destroy()
    await Promise.all(writes)
    if (error instanceof UploadError || error.code) throw error
    throw new UploadError(400, 'Incomplete multipart upload')
  }
}

// Stage outside the watched project and on the same volume. The native handler
// validates, chooses collision-free names and hard-links complete files only.
export async function withUpload(request, projectDir, maxBytes, commit) {
  const size = Number(request.headers['content-length'] ?? 0)
  if (size > maxBytes) throw new UploadError(413, 'Upload exceeds 500 MB')
  if (!/^multipart\/form-data\b/i.test(request.headers['content-type'] ?? '')) {
    throw new UploadError(400, 'Expected multipart/form-data')
  }
  const { bsize, bavail } = await statfs(projectDir)
  if (size > bsize * bavail) throw new UploadError(507, 'Not enough space for this upload')
  const directory = await mkdtemp(join(dirname(projectDir), '.upload-'))
  try {
    const files = await stage(request, directory, maxBytes)
    return await commit(files)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export async function fileVersion(path) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return '"sha256:' + hash.digest('hex') + '"'
}
