// Real stdio plugin and HTTP service. Set PRIVA_DESKTOP_APP_ROOT for both native engines.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { WebSocket } from 'ws'
import { z } from 'zod'
import { unzipSync } from 'fflate'
import { enabledPluginMcpServers } from '../../../src/core/plugin/plugin-mcp.js'
import { creativityTools } from '../../../src/core/plugin/creativity-3d-tools.js'
import { WHITEBOARD_ENDPOINT_ENV } from '../../../src/core/tool/whiteboard.js'
import { WorkerClient } from '../../../src/infrastructure/creativity-3d/worker-client.js'
import { desktopRoutes } from '../../../src/transport/http/route/application-control.js'

const cwd = await mkdtemp(join(tmpdir(), 'creativity-'))
const app = Fastify()
await app.register(websocket)
const root = process.env['PRIVA_DESKTOP_APP_ROOT']
await app.register(desktopRoutes, { allowedOrigins: [], ...(root && { worker: new WorkerClient(root) }) })
const url = await app.listen({ host: '127.0.0.1', port: 0 })
const endpoint = join(cwd, 'endpoint.json')
await writeFile(endpoint, JSON.stringify({ url }))
const session = { provider: 'claude', cwd, sessionId: randomUUID() }
const head = z.object({ projectId: z.uuid(), versionId: z.uuid(), revision: z.number() })
const pending = z.object({ draft: z.object({ id: z.uuid(), impactHash: z.string(), changes: z.array(z.string()), mode: z.string() }) })
const lease = z.object({ id: z.uuid(), epoch: z.number(), owner: z.string(), draftId: z.string().optional() })

async function connect(provider: 'pi' | 'claude') {
  const spec = enabledPluginMcpServers(['creativity-3d'], { ...session, provider })[0]
  assert.ok(spec)
  const client = new Client({ name: 'creativity-probe', version: '1' })
  await client.connect(new StdioClientTransport({ command: spec.command, args: process.argv[2] ? [process.argv[2]] : [...spec.args],
    env: { ...spec.env, [WHITEBOARD_ENDPOINT_ENV]: endpoint, PATH: process.env['PATH'] ?? '' } }))
  const { tools } = await client.listTools()
  assert.equal(tools.length, Object.keys(creativityTools).length)
  const call = async (name: string, args: object = {}, failure?: RegExp): Promise<unknown> => {
    const response = await client.callTool({ name: 'creativity_3d_' + name, arguments: { ...args } })
    const block = response.content[0]
    assert.ok(block?.type === 'text')
    if (failure) { assert.ok(response.isError); assert.match(block.text, failure); return }
    assert.ok(!response.isError, block.text)
    return JSON.parse(block.text) as unknown
  }
  return { call, client }
}

const tab = randomUUID()
const base = '/api/sandbox/native-applications'
let cookie = ''
async function native(path: string, args: object, method = 'POST', expected = 200) {
  const response = await fetch(url + base + path, { method, headers: {
    'Content-Type': 'application/json', Origin: url, 'x-priva-tab': tab, Cookie: cookie,
  }, body: JSON.stringify(args) })
  cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
  const body = await response.text()
  assert.equal(response.status, expected, body)
  return JSON.parse(body) as unknown
}

async function attach(path: string, epoch: number, mode: 'watch' | 'input') {
  const { token } = z.object({ token: z.string() }).parse(await native(path + '/attachments', { expectedEpoch: epoch, mode }))
  const stream = url.replace('http:', 'ws:') + base + path + '/stream'
  const ws = new WebSocket(stream, token, { origin: url, headers: { Cookie: cookie } })
  const [hello] = await once(ws, 'message') as [Buffer]
  assert.match(hello.toString(), /^RFB /u)
  const second = new WebSocket(stream, token, { origin: url, headers: { Cookie: cookie } })
  const [error] = await once(second, 'error') as [Error]
  assert.match(error.message, /404/u)
  return ws
}

try {
  const { call, client } = await connect('claude')
  try {
    const initial = head.parse(await call('create_project', { title: 'Probe', template: root ? 'camera' : 'blank', requestId: randomUUID() }))
    const { projectId } = initial
    const pi = await connect('pi')
    try {
      await pi.call('get_project', { projectId }, /NOT_FOUND/u)
      await pi.call('create_project', { title: 'Pi', template: 'blank', requestId: randomUUID() })
    } finally { await pi.client.close() }
    await call('open_preview', { projectId })
    console.log('Claude and Pi MCP discovery, session isolation and preview OK')
    if (root) {
      const snapshot = z.object({ head: z.object({ sources: z.array(z.object({ id: z.uuid(), engine: z.string() })) }) })
      const project = snapshot.parse(await call('get_project', { projectId }))
      const scene = project.head.sources.find(item => item.engine === 'blender')
      const part = project.head.sources.find(item => item.engine === 'freecad')
      assert.ok(scene && part)
      const pick = { projectId, sourceId: scene.id }
      const solid = { projectId, sourceId: part.id }
      const objects = z.object({ objects: z.array(z.object({ id: z.uuid(), name: z.string(), material: z.object({ color: z.string() }) })) })
      const before = objects.parse(await call('inspect_scene', pick)).objects
      const ring = before.find(o => o.name === 'Lens ring')
      assert.ok(ring)
      const write = (v: z.infer<typeof head>) => ({ projectId: v.projectId, expectedVersionId: v.versionId, expectedRevision: v.revision, requestId: randomUUID() })
      const apply = async (v: z.infer<typeof head>, raw: unknown) => {
        const { draft } = pending.parse(raw)
        return head.parse(await call('apply_draft', { ...write(v), draftId: draft.id, impactHash: draft.impactHash }))
      }
      const edit = { ...pick, ...write(initial), summary: 'Finish', mode: 'live', reason: 'Iterating with native controls',
        edits: [{ op: 'update', objectId: ring.id, material: { color: '#436EFF', roughness: 0.5 } }] }
      const preview = pending.parse(await call('edit_scene', edit))
      assert.equal(preview.draft.mode, 'live')
      assert.deepEqual(preview.draft.changes, ['Lens ring'])
      const v2 = await apply(initial, preview)
      const after = objects.parse(await call('inspect_scene', pick)).objects
      assert.equal(after.find(o => o.id === ring.id)?.material.color, '#436EFF')
      assert.deepEqual(before.filter(o => o.id !== ring.id), after.filter(o => o.id !== ring.id))
      await call('edit_scene', { ...edit, requestId: randomUUID() }, /VERSION_CONFLICT/u)
      console.log('Blender object identity, Live edit, apply and stale version rejection OK')
      const desktop = { ...pick, space: 'studio', objectId: ring.id, mode: 'desktop', reason: 'User wants to inspect the scene in Blender' }
      await call('open_preview', { ...desktop, objectId: randomUUID() }, /NOT_FOUND/u)
      await call('open_preview', { ...desktop, space: 'cad' }, /does not match/u)
      const previewTarget = z.object({ mode: z.literal('desktop'), sourceId: z.uuid() }).parse(await call('open_preview', desktop))
      assert.equal(previewTarget.sourceId, scene.id)
      await native('/browser', {})
      const opened = lease.parse(await native('/sessions', { session, ...write(v2), sourceId: scene.id, app: 'blender' }))
      const path = '/sessions/' + opened.id
      const watch = await attach(path, opened.epoch, 'watch')
      const held = lease.parse(await native(path + '/control', { expectedEpoch: opened.epoch, action: 'take', requestId: randomUUID() }))
      assert.equal(held.owner, 'human')
      watch.terminate()
      const input = await attach(path, held.epoch, 'input')
      await call('edit_scene', { ...edit, ...write(v2) }, /CONTROL_HELD/u)
      const released = lease.parse(await native(path + '/control', { expectedEpoch: held.epoch, action: 'release', requestId: randomUUID() }))
      assert.equal(released.owner, 'agent')
      assert.ok(released.draftId)
      input.terminate()
      await native(path + '/attachments', { expectedEpoch: held.epoch, mode: 'input' }, 'POST', 409)
      await native(path, { expectedEpoch: released.epoch, requestId: randomUUID(), discard: false }, 'DELETE')
      const v3 = await apply(v2, await call('get_project', { projectId }))
      console.log('Watch, one-use tickets, exclusive control, handoff and native checkpoint OK')
      const design = z.object({ design: z.object({ holes: z.array(z.object({ id: z.uuid(), diameter: z.number() })) }) })
      const feature = design.parse(await call('inspect_design', solid)).design.holes[0]
      assert.ok(feature)
      const { impactHash } = z.object({ impactHash: z.string() }).parse(await call('inspect_design', { ...solid, featureId: feature.id }))
      const change = { ...write(v3), ...solid, summary: 'Left hole', featureId: feature.id, impactHash, scope: 'detach_selected',
        values: { diameter: { unit: 'mm', value: 5.2 } } }
      const v4 = await apply(v3, await call('set_parameters', change))
      assert.deepEqual(design.parse(await call('inspect_design', solid)).design.holes.map(h => h.diameter), [5.2, 4.2])
      const output = z.object({ output: z.object({ id: z.uuid(), checks: z.object({ openEdges: z.number(), windingErrors: z.number() }) }) })
        .parse(await call('export_asset', { ...solid, versionId: v4.versionId, format: 'bundle', requestId: randomUUID() })).output
      assert.equal(output.checks.openEdges + output.checks.windingErrors, 0)
      const query = new URLSearchParams({ ...session, projectId, kind: 'output', versionId: v4.versionId })
      const zip = await fetch(url + '/api/sandbox/creativity-3d/assets/' + output.id + '?' + query.toString())
      assert.equal(zip.status, 200)
      const bundle = unzipSync(new Uint8Array(await zip.arrayBuffer()))
      const manifest = z.object({ files: z.array(z.object({ name: z.string(), digest: z.string(), bytes: z.number() })) })
        .parse(JSON.parse(Buffer.from(bundle['manifest.json'] ?? []).toString('utf8')))
      for (const name of ['source.FCStd', 'preview.step', 'mesh.3mf', 'mesh.stl']) {
        const data = bundle[name]
        assert.ok(data?.length)
        const entry = manifest.files.find(file => file.name === name)
        assert.equal(entry?.bytes, data.length)
        assert.equal(entry.digest, createHash('sha256').update(data).digest('hex'))
      }
      const restore = async (sourcePath: 'source.FCStd' | 'preview.step') => {
        const data = bundle[sourcePath]
        assert.ok(data)
        await writeFile(join(cwd, sourcePath), data)
        const saved = head.parse(await call('import_asset', { sourcePath, target: 'cad', title: 'Reopened', requestId: randomUUID() }))
        const copy = snapshot.parse(await call('get_project', { projectId: saved.projectId })).head.sources[0]
        assert.equal(copy?.engine, 'freecad')
        return { saved, ref: { projectId: saved.projectId, sourceId: copy.id } }
      }
      const reopened = await restore('source.FCStd')
      const dependencies = z.object({ impactHash: z.string(), affected: z.array(z.object({ id: z.uuid() })) })
        .parse(await call('inspect_design', { ...reopened.ref, featureId: feature.id }))
      assert.deepEqual(dependencies.affected, [{ id: feature.id }])
      await apply(reopened.saved, await call('set_parameters', { ...change, ...write(reopened.saved), ...reopened.ref,
        impactHash: dependencies.impactHash, scope: 'shared', values: { diameter: { unit: 'mm', value: 5.4 } } }))
      assert.deepEqual(design.parse(await call('inspect_design', reopened.ref)).design.holes.map(h => h.diameter), [5.4, 4.2])
      assert.deepEqual(design.parse(await call('inspect_design', solid)).design.holes.map(h => h.diameter), [5.2, 4.2])
      const step = await restore('preview.step')
      const exchange = z.object({ design: z.null(), geometry: z.object({ solids: z.literal(1),
        cylinders: z.array(z.object({ diameter: z.number() })) }) }).parse(await call('inspect_design', step.ref))
      assert.deepEqual(exchange.geometry.cylinders.map(h => h.diameter).sort((a, b) => a - b), [4.2, 5.2])
      console.log('All package digests, editable FCStd identities and independent STEP solid OK')
      const job = z.object({ jobId: z.uuid() }).parse(await call('render_scene', { ...pick, versionId: v4.versionId,
        requestId: randomUUID(), width: 240, height: 180, samples: 2 }))
      for (let i = 0; i < 80; i++) {
        const info = z.object({ phase: z.string(), error: z.string().optional() }).parse(await call('get_job', { projectId, ...job }))
        if (info.phase === 'completed') break
        assert.ok(!info.error && i < 79, info.error)
        await delay(400)
      }
      console.log('FreeCAD detached diameter, solid reopen, manufacturing ZIP and CPU render OK')
    }
  } finally { await client.close() }
} finally {
  await app.close()
  await rm(cwd, { recursive: true, force: true })
}
