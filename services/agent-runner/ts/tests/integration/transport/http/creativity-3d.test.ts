import { randomUUID } from 'node:crypto'
import { link, mkdtemp, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import multipart from '@fastify/multipart'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { creativityRoutes } from '../../../../src/transport/http/route/creativity-3d.js'
import { storeFor } from '../../../../src/harness/creativity-3d/creativity-service.js'

describe('3D Creativity HTTP', () => {
  it('serves Range only for a registered asset, guards browser actions and rejects arbitrary operations', async () => {
    const cwd = await mkdtemp(join(tmpdir(), '3d-http-'))
    const app = Fastify()
    await app.register(websocket)
    await app.register(creativityRoutes, { allowedOrigins: ['http://localhost:5173'] })
    const session = { provider: 'standalone' as const, cwd }
    const endpoint = '/api/sandbox/creativity-3d'
    const native = '/api/sandbox/native-applications'
    const call = async (name: string, args: object) => await app.inject({ method: 'POST', url: endpoint + '/call', payload: { name, args, session } })
    try {
      const bytes = Buffer.from('solid probe\nendsolid probe\n')
      await writeFile(join(cwd, 'probe.stl'), bytes)
      const response = await call('import_asset', { title: 'Probe', sourcePath: 'probe.stl', target: 'viewer', requestId: randomUUID() })
      expect(response.statusCode).toBe(200)
      const { projectId, versionId } = z.object({ projectId: z.uuid(), versionId: z.uuid() }).parse(response.json())
      const snapshot = await call('get_project', { projectId })
      const id = z.object({ head: z.object({ sources: z.array(z.object({ id: z.uuid() })) }) }).parse(snapshot.json()).head.sources[0]?.id
      const query = new URLSearchParams({ ...session, projectId, versionId, kind: 'preview' }).toString()
      const range = await app.inject({ method: 'GET', url: endpoint + '/assets/' + String(id) + '?' + query, headers: { range: 'bytes=0-4' } })
      expect(range.statusCode).toBe(206)
      expect(range.body).toBe('solid')
      const url = endpoint + '/assets/' + String(id) + '?' + query
      const head = await app.inject({ method: 'HEAD', url })
      expect(head.statusCode).toBe(200)
      expect(head.body).toBe('')
      expect(head.headers['content-length']).toBe(String(bytes.length))
      expect((await app.inject({ url, headers: { 'if-none-match': String(head.headers.etag) } })).statusCode).toBe(304)
      expect((await app.inject({ url, headers: { range: 'bytes=1000-' } })).statusCode).toBe(416)
      expect((await app.inject({ url, headers: { range: 'bytes=0-4', 'if-range': '"another"' } })).rawPayload).toEqual(bytes)
      const store = await storeFor(session, projectId)
      const file = (await store.read()).head.sources[0]?.source
      if (!file) throw new Error('Missing source')
      const path = await store.path(file)
      const original = await stat(path)
      const check = async () => {
        await utimes(path, original.atime, original.mtime)
        const res = await app.inject({ url, headers: { range: 'bytes=0-4' } })
        expect(res.statusCode).toBe(400)
        expect(res.body).toContain('changed outside')
      }
      await writeFile(path, Buffer.alloc(bytes.length, 42))
      await check()
      await writeFile(path, bytes)
      expect((await app.inject({ url })).rawPayload).toEqual(bytes)
      await rename(path, path + '.saved')
      await writeFile(path, Buffer.alloc(bytes.length, 35))
      await check()
      await rm(path)
      await symlink(path + '.saved', path)
      expect((await app.inject({ url })).statusCode).toBe(400)
      await rm(path)
      await link(path + '.saved', path)
      expect((await app.inject({ url })).statusCode).toBe(400)
      expect((await app.inject({ url: endpoint + '/assets/' + randomUUID() + '?' + query })).statusCode).toBe(404)
      expect((await call('execute_python', {})).statusCode).toBe(400)
      expect((await call('get_project', { projectId, cwd: '/tmp' })).statusCode).toBe(400)
      expect((await call('capture_view', { projectId, versionId })).statusCode).toBe(503)
      expect((await app.inject({ method: 'POST', url: native + '/browser' })).statusCode).toBe(403)
      const headers = { origin: 'http://localhost:5173' }
      const browser = await app.inject({ method: 'POST', url: native + '/browser', headers })
      expect(browser.statusCode).toBe(200)
      expect(browser.headers['set-cookie']).toContain('HttpOnly')
      expect((await app.inject({ method: 'POST', url: native + '/browser?target=localhost', headers })).statusCode).toBe(403)
      const body = { app: 'blender', projectId, expectedVersionId: versionId, sourceId: id, expectedRevision: 1, requestId: randomUUID(), session }
      expect((await app.inject({ method: 'POST', url: native + '/sessions', headers, payload: body })).statusCode).toBe(403)
      expect((await app.inject({ method: 'POST', url: native + '/sessions', headers, payload: { ...body, command: 'other' } })).statusCode).toBe(400)
    } finally {
      await app.close()
      await rm(cwd, { recursive: true, force: true })
    }
  })

  it('streams multipart uploads and checks replay against file bytes', async () => {
    const cwd = await mkdtemp(join(tmpdir(), '3d-import-'))
    const app = Fastify()
    await app.register(multipart)
    await app.register(websocket)
    await app.register(creativityRoutes, { allowedOrigins: [] })
    const session = { provider: 'standalone', cwd }
    const args = { requestId: randomUUID(), title: 'Test', target: 'viewer' }
    const endpoint = '/api/sandbox/creativity-3d'
    const upload = async (content: string) => await app.inject({ method: 'POST', url: endpoint + '/import',
      headers: { 'content-type': 'multipart/form-data; boundary=priva' },
      payload: ['--priva', 'Content-Disposition: form-data; name="metadata"', '', JSON.stringify({ session, args }),
        '--priva', 'Content-Disposition: form-data; name="file"; filename="part.stl"', 'Content-Type: application/octet-stream',
        '', content, '--priva--', ''].join('\r\n') })
    try {
      expect((await upload('')).statusCode).toBe(400)
      const first = await upload('solid\nendsolid')
      expect(first.statusCode, first.body).toBe(200)
      const { jobId, projectId } = z.object({ jobId: z.uuid(), projectId: z.uuid() }).parse(first.json())
      await vi.waitFor(async () => {
        const status = await app.inject({ method: 'POST', url: endpoint + '/call',
          payload: { session, name: 'get_job', args: { jobId, projectId } } })
        expect(status.json()).toMatchObject({ phase: 'completed' })
      })
      expect((await upload('solid\nendsolid')).json()).toMatchObject({ jobId, projectId })
      expect((await upload('other')).statusCode).toBe(409)
    } finally {
      await app.close()
      await rm(cwd, { recursive: true, force: true })
    }
  })
})
