import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'

import { NodeUserFileSystem } from '../../../../src/infrastructure/filesystem/node-user-file-system.js'
import { buildHttpServer } from '../../../../src/transport/http/server.js'
import { createTestAgentServices } from '../../../support/model-profile.js'

describe('/api/sandbox/files', () => {
  let testRoot: string
  let workspace: string
  let canonicalWorkspace: string
  let staging: string
  let server: FastifyInstance

  beforeEach(async () => {
    testRoot = await mkdtemp(join(tmpdir(), 'priva-user-files-http-test-'))
    workspace = join(testRoot, 'workspace')
    staging = join(testRoot, 'staging')
    await Promise.all([mkdir(workspace), mkdir(staging)])
    canonicalWorkspace = await realpath(workspace)
    const services = createTestAgentServices(join(testRoot, 'runtime'))
    server = buildHttpServer({
      userFileSystem: new NodeUserFileSystem({
        initialDirectory: workspace,
        temporaryDirectory: staging,
        maxUploadBytes: 16,
      }),
      modelProfileService: services.modelProfileService,
      agentProfileService: services.agentProfileService,
    })
    await server.ready()
  })

  afterEach(async () => {
    await server.close()
    await rm(testRoot, { recursive: true, force: true })
  })

  it('lists, creates, previews, and downloads files without authentication', async () => {
    await writeFile(join(workspace, 'hello world.txt'), 'hello')

    const listResponse = await server.inject({
      method: 'GET',
      url: '/api/sandbox/files/list',
    })
    expect(listResponse.statusCode).toBe(200)
    expect(parseJson(listResponse.body)).toMatchObject({
      root: canonicalWorkspace,
      path: canonicalWorkspace,
      parent: null,
      entries: [{
        path: join(canonicalWorkspace, 'hello world.txt'),
        name: 'hello world.txt',
        type: 'file',
        size: 5,
      }],
    })

    const mkdirResponse = await server.inject({
      method: 'POST',
      url: '/api/sandbox/files/mkdir',
      payload: { directory: '.', name: 'reports' },
    })
    expect(mkdirResponse.statusCode).toBe(201)
    expect(parseJson(mkdirResponse.body)).toEqual({
      path: join(canonicalWorkspace, 'reports'),
      name: 'reports',
    })

    const fileQuery = new URLSearchParams({ path: 'hello world.txt' })
    fileQuery.set('_priva_refresh', '1')
    const previewResponse = await server.inject({
      method: 'GET',
      url: `/api/sandbox/files/preview?${fileQuery.toString()}`,
    })
    expect(previewResponse.statusCode).toBe(200)
    expect(parseJson(previewResponse.body)).toMatchObject({
      name: 'hello world.txt',
      mime_type: 'text/plain',
      content: 'hello',
      is_binary: false,
      preview_url: null,
      preview_error: null,
    })

    const downloadResponse = await server.inject({
      method: 'GET',
      url: `/api/sandbox/files/download?${new URLSearchParams({ path: 'hello world.txt' }).toString()}`,
    })
    expect(downloadResponse.statusCode).toBe(200)
    expect(downloadResponse.headers['content-disposition']).toBe(
      "attachment; filename*=UTF-8''hello%20world.txt",
    )
    expect(downloadResponse.body).toBe('hello')

    await writeFile(join(canonicalWorkspace, 'reports', 'report.txt'), 'report')
    const deleteResponse = await server.inject({
      method: 'DELETE',
      url: `/api/sandbox/files?${new URLSearchParams({
        path: join(canonicalWorkspace, 'reports'),
      }).toString()}`,
    })
    expect(deleteResponse.statusCode).toBe(200)
    expect(parseJson(deleteResponse.body)).toEqual({
      status: 'ok',
      path: join(canonicalWorkspace, 'reports'),
    })
    await expect(readdir(join(canonicalWorkspace, 'reports'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('reports in-place and replacement writes for the subscribed Office path and checks the revision on download', async () => {
    const file = join(workspace, 'review.docx')
    await writeFile(file, 'original')
    const url = await server.listen({ host: '127.0.0.1', port: 0 })
    const query = new URLSearchParams({ path: file }).toString()
    const stream = url.replace('http:', 'ws:') + '/api/sandbox/files/office-stream?' + query
    const socket = new WebSocket(stream)
    const next = async () => {
      const [bytes] = await once(socket, 'message') as [Buffer]
      return JSON.parse(bytes.toString()) as { revision: string; size: number }
    }
    try {
      const first = await next()
      expect(first.size).toBe(8)
      const download = '/api/sandbox/files/download?' + query + '&officeRevision=' + first.revision
      expect((await server.inject({ url: download })).body).toBe('original')
      await writeFile(file, 'rewritten')
      const second = await next()
      expect(second.revision).not.toBe(first.revision)
      expect((await server.inject({ url: download })).statusCode).toBe(412)
      await writeFile(file + '.tmp', 'rewritten')
      await rename(file + '.tmp', file)
      const replacement = await next()
      expect(replacement.revision).not.toBe(second.revision)
      const outside = join(staging, 'private.docx')
      await writeFile(outside, 'outside')
      await symlink(outside, file + '.tmp')
      await rename(file + '.tmp', file)
      expect((await once(socket, 'close'))[0]).toBe(1008)
      expect((await server.inject({ url: download })).statusCode).toBe(403)
    } finally {
      socket.terminate()
    }
  })

  it('saves binary Office files atomically using the version opened in the editor', async () => {
    const file = join(workspace, 'budget.XLSX')
    const original = Buffer.from([0x50, 0x4b, 0x00, 0xff])
    await writeFile(file, original, { mode: 0o640 })
    const url = '/api/sandbox/files/content?path=budget.XLSX'
    const opened = await server.inject({ url })
    const revision = `"${createHash('sha256').update(original).digest('hex')}"`
    expect(opened.statusCode).toBe(200)
    expect(opened.headers.etag).toBe(revision)
    expect(opened.rawPayload).toEqual(original)
    const metadata = await server.inject({ method: 'HEAD', url })
    expect(metadata.statusCode).toBe(200)
    expect(metadata.headers.etag).toBe(revision)
    expect(metadata.rawPayload).toHaveLength(0)

    const headers = { 'content-type': 'application/octet-stream', 'if-match': revision }
    const candidates = [Buffer.from([0xfe, 0]), Buffer.from([0x00, 0xfd])]
    const saves = await Promise.all(candidates.map(payload => server.inject({ method: 'PUT', url, headers, payload })))
    expect(saves.map(({ statusCode }) => statusCode).sort()).toEqual([204, 412])
    const index = saves.findIndex(({ statusCode }) => statusCode === 204)
    const reopened = await server.inject({ url })
    expect(reopened.rawPayload).toEqual(candidates[index])
    expect(saves[index]?.headers.etag).toBe(reopened.headers.etag)
    expect(reopened.headers.etag).not.toBe(revision)
    expect((await stat(file)).mode & 0o777).toBe(0o640)
    await writeFile(file, 'agent edit')
    const conflict = await server.inject({ method: 'PUT', url, headers: { ...headers, 'if-match': String(reopened.headers.etag) }, payload: original })
    expect(conflict.statusCode).toBe(412)
    expect(await readFile(file, 'utf8')).toBe('agent edit')
    expect(await readdir(workspace)).toEqual(['budget.XLSX'])
    await rm(file)
    expect((await server.inject({ method: 'PUT', url, headers, payload: original })).statusCode).toBe(412)
  })

  it('limits editable file paths, formats, sizes and unconditional writes', async () => {
    const outside = join(staging, 'linked.docx')
    await writeFile(outside, 'untouched')
    await symlink(outside, join(workspace, 'link.docx'))
    const route = '/api/sandbox/files/content?path='
    const headers = { 'content-type': 'application/octet-stream', 'if-match': `"${'a'.repeat(64)}"` }
    expect((await server.inject({ url: route + 'link.docx' })).statusCode).toBe(403)
    expect((await server.inject({ method: 'PUT', url: route + 'link.docx', headers, payload: Buffer.from('x') })).statusCode).toBe(403)
    expect(await readFile(outside, 'utf8')).toBe('untouched')
    await writeFile(join(workspace, 'large.pptx'), Buffer.alloc(17))
    expect((await server.inject({ url: route + 'large.pptx' })).statusCode).toBe(413)
    expect((await server.inject({ method: 'PUT', url: route + 'large.pptx', headers, payload: Buffer.alloc(17) })).statusCode).toBe(413)
    expect((await server.inject({ method: 'PUT', url: route + 'large.pptx', headers: { 'content-type': 'application/octet-stream' }, payload: Buffer.alloc(3) })).statusCode).toBe(428)
    await writeFile(join(workspace, 'script.sh'), 'hi')
    expect((await server.inject({ url: route + 'script.sh' })).statusCode).toBe(415)
  })

  it('answers batched existence checks and rejects oversized batches', async () => {
    await writeFile(join(workspace, 'a.txt'), 'a')

    const response = await server.inject({
      method: 'POST',
      url: '/api/sandbox/files/exists',
      payload: { paths: ['a.txt', 'missing.txt', workspace] },
    })
    expect(response.statusCode).toBe(200)
    expect(parseJson(response.body)).toEqual({
      exists: { 'a.txt': true, 'missing.txt': false, [workspace]: false },
    })

    const tooMany = await server.inject({
      method: 'POST',
      url: '/api/sandbox/files/exists',
      payload: { paths: Array.from({ length: 501 }, (_, index) => `f${index}`) },
    })
    expect(tooMany.statusCode).toBe(422)
  })

  it.each([
    ['sample #1.MP4', 'video/mp4'], ['sample.webm', 'video/webm'], ['sample.mov', 'video/quicktime'],
  ])('previews %s by URL and serves byte ranges without the text limit', async (name, mime) => {
    const size = 3 * 1024 * 1024 + 9
    await writeFile(join(workspace, name), Buffer.alloc(size, 65))
    const result = await server.inject({ url: '/api/sandbox/files/preview?' + new URLSearchParams({ path: name }).toString() })
    const preview = result.json<{ preview_url: string }>()
    expect(preview).toMatchObject({ mime_type: mime, size, content: null, preview_error: null })
    expect(new URL(preview.preview_url, 'http://localhost').searchParams.get('path')).toBe(join(canonicalWorkspace, name))
    const segment = await server.inject({ url: preview.preview_url, headers: { range: 'bytes=-9' } })
    expect(segment.statusCode).toBe(206)
    expect(segment.headers['content-type']).toBe(mime)
    expect(segment.headers['content-range']).toBe(`bytes ${size - 9}-${size - 1}/${size}`)
    expect(segment.rawPayload).toEqual(Buffer.alloc(9, 65))
  })

  it.each(['main.ts', 'main.mts'])('does not classify %s as transport stream video', async name => {
    const content = 'export const name = "demo"'
    await writeFile(join(workspace, name), content)
    const result = await server.inject({ url: '/api/sandbox/files/preview?path=' + name })
    expect(result.json()).toMatchObject({ content, preview_url: null })
  })

  it('returns text content at the 3 MiB preview limit', async () => {
    const size = 3 * 1024 * 1024
    await writeFile(join(workspace, 'large.txt'), Buffer.alloc(size, 97))
    const response = await server.inject({ method: 'GET', url: '/api/sandbox/files/preview?path=large.txt' })
    expect(response.statusCode).toBe(200)
    const body = response.json<{ content: string }>()
    expect(body).toMatchObject({ size, is_binary: false, preview_error: null })
    expect(typeof body.content).toBe('string')
    expect(Buffer.byteLength(body.content)).toBe(size)
  })

  it('returns an explicit preview error above 3 MiB and still allows downloading', async () => {
    const size = 3 * 1024 * 1024 + 1
    await writeFile(join(workspace, 'large.txt'), Buffer.alloc(size, 97))
    const response = await server.inject({ method: 'GET', url: '/api/sandbox/files/preview?path=large.txt' })
    expect(response.statusCode).toBe(200)
    expect(parseJson(response.body)).toMatchObject({
      name: 'large.txt',
      size,
      content: null,
      is_binary: false,
      preview_url: null,
      preview_error: 'too-large',
    })

    const download = await server.inject({ method: 'GET', url: '/api/sandbox/files/download?path=large.txt' })
    expect(download.statusCode).toBe(200)
    expect(Buffer.byteLength(download.body)).toBe(size)
  })

  it('answers an unsatisfiable Range and a malformed JSON body in the API error shape', async () => {
    await writeFile(join(workspace, 'small.txt'), 'abc')
    const range = await server.inject({
      method: 'GET', url: '/api/sandbox/files/download?path=small.txt', headers: { range: 'bytes=999-' },
    })
    expect(range.statusCode).toBe(416)
    expect(range.headers['content-type']).toContain('application/json')
    expect(parseJson(range.body)).toHaveProperty('detail')

    const malformed = await server.inject({
      method: 'POST', url: '/api/sandbox/files/exists', headers: { 'content-type': 'application/json' }, payload: '{"paths":',
    })
    expect(malformed.statusCode).toBe(400)
    expect(parseJson(malformed.body)).toHaveProperty('detail')
  })

  it('keeps directory navigation within WORKSPACE_DIR', async () => {
    await mkdir(join(workspace, 'project'))
    const nested = await server.inject({ method: 'GET', url: '/api/sandbox/files/list?path=project' })
    expect(nested.statusCode).toBe(200)
    expect(parseJson(nested.body)).toMatchObject({
      root: canonicalWorkspace, path: join(canonicalWorkspace, 'project'), parent: canonicalWorkspace,
    })
    const outside = await server.inject({ method: 'GET', url: '/api/sandbox/files/list?path=..' })
    expect(outside.statusCode).toBe(403)
    expect(parseJson(outside.body)).toMatchObject({ detail: 'Directory is outside WORKSPACE_DIR: ..' })
  })

  it('accepts the existing file-first multipart field order and prevents overwrite', async () => {
    const upload = multipartUpload('note.txt', 'streamed upload', workspace)
    const uploadResponse = await server.inject({
      method: 'POST',
      url: '/api/sandbox/files/upload',
      headers: upload.headers,
      payload: upload.payload,
    })
    expect(uploadResponse.statusCode).toBe(200)
    expect(parseJson(uploadResponse.body)).toEqual({
      status: 'ok',
      path: join(canonicalWorkspace, 'note.txt'),
      name: 'note.txt',
      size: 15,
    })
    expect(await readFile(join(workspace, 'note.txt'), 'utf8')).toBe('streamed upload')

    const duplicate = multipartUpload('note.txt', 'replacement', workspace)
    const duplicateResponse = await server.inject({
      method: 'POST',
      url: '/api/sandbox/files/upload',
      headers: duplicate.headers,
      payload: duplicate.payload,
    })
    expect(duplicateResponse.statusCode).toBe(409)
    expect(await readFile(join(workspace, 'note.txt'), 'utf8')).toBe('streamed upload')
  })

  it('returns 413 and cleans staging when a multipart upload exceeds the limit', async () => {
    const upload = multipartUpload('large.txt', '12345678901234567', workspace)
    const response = await server.inject({
      method: 'POST',
      url: '/api/sandbox/files/upload',
      headers: upload.headers,
      payload: upload.payload,
    })

    expect(response.statusCode).toBe(413)
    expect(parseJson(response.body)).toEqual({
      detail: 'File exceeds the 16 bytes upload limit',
    })
    expect(await readdir(staging)).toEqual([])
    await expect(readFile(join(workspace, 'large.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('stores same-name chat attachments at distinct paths and serves them for preview', async () => {
    const paths: string[] = []
    for (const content of ['first', 'second']) {
      const upload = multipartUpload('report.txt', content, workspace, 'attachment')
      const response = await server.inject({ method: 'POST', url: '/api/sandbox/files/upload', headers: upload.headers, payload: upload.payload })
      expect(response.statusCode).toBe(200)
      const file = JSON.parse(response.body) as { path: string; name: string; size: number }
      expect(file.name).toBe('report.txt')
      expect(file.path.startsWith(join(canonicalWorkspace, '.priva-attachments') + '/')).toBe(true)
      expect(await readFile(file.path, 'utf8')).toBe(content)
      paths.push(file.path)
      const preview = await server.inject({ method: 'GET', url: `/api/sandbox/files/preview?${new URLSearchParams({ path: file.path }).toString()}` })
      expect(preview.statusCode).toBe(200)
      expect(parseJson(preview.body)).toMatchObject({ content })
    }
    expect(paths[0]).not.toBe(paths[1])
    expect(await readdir(staging)).toEqual([])
  })
})

interface MultipartRequest {
  readonly headers: Readonly<Record<string, string>>
  readonly payload: Buffer
}

function multipartUpload(
  fileName: string,
  content: string,
  directory: string,
  purpose?: string,
): MultipartRequest {
  const boundary = 'priva-file-api-test-boundary'
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n`
      + `Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n`
      + 'Content-Type: application/octet-stream\r\n\r\n',
    ),
    Buffer.from(content),
    Buffer.from(
      `\r\n--${boundary}\r\n`
      + 'Content-Disposition: form-data; name="directory"\r\n\r\n'
      + `${directory}\r\n`
      + (purpose === undefined ? '' : `--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\n${purpose}\r\n`)
      + `--${boundary}--\r\n`,
    ),
  ])

  return {
    headers: {
      'content-length': String(payload.byteLength),
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    payload,
  }
}

function parseJson(body: string): unknown {
  return JSON.parse(body) as unknown
}
