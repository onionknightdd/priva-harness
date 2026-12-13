import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { expect, it, vi } from 'vitest'
import type { MotionWorker } from '../../../../src/core/contract/motion.js'
import { StudioGateway } from '../../../../src/infrastructure/motion/studio-gateway.js'

it('limits each Studio origin to its own project, editor operations and lifetime', async () => {
  const calls: string[] = []
  const worker: MotionWorker = {
    directory: '/unused', studio: 'http://127.0.0.1:1', idle: false, busy: false, lastUsed: 0, close: vi.fn(() => Promise.resolve()),
    call(name) {
      calls.push(name)
      return Promise.resolve({ ok: true })
    },
  }
  const runtime = new StudioGateway()
  const projectId = randomUUID()
  const parent = 'http://127.0.0.1:15173'
  try {
    const seat = await runtime.open(worker, projectId, parent)
    const otherId = randomUUID()
    const other = await runtime.open(worker, otherId, parent)
    runtime.assertProject(worker, seat.key, projectId)
    expect(() => runtime.assertProject(worker, seat.key, otherId)).toThrow(/PROJECT_NOT_FOUND/u)
    expect(() => runtime.assertProject({ ...worker }, seat.key, projectId)).toThrow(/expired/u)
    runtime.expire(worker, otherId)
    expect(() => runtime.assertProject(worker, other.key, otherId)).toThrow(/expired/u)
    expect(() => runtime.heartbeat(worker, other.key, false, true)).not.toThrow()
    expect(() => runtime.heartbeat(worker, other.key, false, false)).toThrow(/expired/u)
    expect(() => runtime.heartbeat({ ...worker }, seat.key, false, true)).toThrow(/expired/u)
    const { host, port, origin } = new URL(seat.url)
    const send = async (path: string, body?: object, source = origin) => await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', headers: { host, origin: source } }, res => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
      req.end(body ? JSON.stringify(body) : undefined)
    })
    expect(await send('/api/projects')).toBe(200)
    expect(await send('/api/projects?projectId=' + randomUUID())).toBe(403)
    expect(await send('/api/projects/' + randomUUID() + '/preview')).toBe(404)
    expect(await send('/api/projects/' + projectId + '/files/..%2Fsecret')).toBe(403)
    expect(await send('/api/projects/' + projectId + '/render', {})).toBe(404)
    expect(await send('/api/projects/' + projectId + '/registry/install', {})).toBe(404)
    const api = '/motion-api/phase1/call'
    const read = { name: 'openmotion_get_project', arguments: { projectId } }
    expect(await send(api, read, parent)).toBe(403)
    expect(await send(api, { ...read, arguments: { projectId: randomUUID() } })).toBe(403)
    expect(await send(api, { ...read, name: 'openmotion_import_assets' })).toBe(403)
    expect(await send(api, { ...read, name: 'openmotion_media_use' })).toBe(403)
    expect(await send(api, { ...read, name: 'openmotion_delete_project' })).toBe(403)
    expect(await send('/__close_project?projectId=' + projectId, {})).toBe(404)
    expect(await send(api, read)).toBe(200)
    expect(calls).toEqual(['get_project'])
    const version = { projectId, requestId: randomUUID(), expectedRevision: 'a'.repeat(64), expectedVersionId: randomUUID() }
    const canvas = { compositionPath: 'index.html', ratio: '9:16', fit: 'cover' }
    const edit = (args: object) => send(api, { name: 'openmotion_edit_project', arguments: args })
    expect(await edit({ projectId, canvas })).toBe(403)
    expect(await edit({ ...version, canvas, files: [{ path: 'index.html', content: '' }] })).toBe(403)
    expect(await edit({ ...version, canvas })).toBe(200)
    expect(await edit({ ...version, files: [], assetNames: [{ path: 'assets/a.mp4', name: 'Clip' }] })).toBe(200)
    const caption = (transcript: object) => send(api, {
      name: 'openmotion_assets_use', arguments: { action: 'transcript', transcript },
    })
    const toggle = { ...version, command: 'caption_toggle', compositionPath: 'index.html', visible: true }
    expect(await caption({ ...toggle, expectedVersionId: undefined })).toBe(403)
    expect(await caption({ ...toggle, projectId: randomUUID() })).toBe(403)
    expect(await caption(toggle)).toBe(200)
    expect(await caption({ projectId, command: 'caption_tracks', compositionPath: 'index.html' })).toBe(200)
    expect(calls).toEqual(['get_project', 'edit_project', 'edit_project', 'assets_use', 'assets_use'])
    expect(() => runtime.heartbeat({ ...worker }, seat.key, false, false)).toThrow(/expired/u)
    runtime.heartbeat(worker, seat.key, true, false)
    expect(runtime.saving(worker, projectId)).toBe(true)
    runtime.heartbeat(worker, seat.key, false, true)
    expect(await send('/api/projects')).toBe(403)
  } finally { runtime.close() }
})
