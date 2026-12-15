import { mkdtemp, mkdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { afterEach, expect, it, vi } from 'vitest'
import type { MotionRuntime, MotionWorker } from '../../../../src/core/contract/motion.js'
import { motionRoutes } from '../../../../src/transport/http/route/motion.js'
import { motionTools } from '../../../../src/core/plugin/motion-tools.js'
import { enabledPluginMcpServers } from '../../../../src/core/plugin/plugin-mcp.js'
import { resolveClaudeQueryOptions } from '../../../../src/provider/claude/claude-runtime.js'
import { testRunSpec } from '../../../support/run-spec.js'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
async function fixture() {
  const cwd = await mkdtemp(join(tmpdir(), 'motion-'))
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  const workers: MotionWorker[] = []
  const calls: string[] = []
  const runtime: MotionRuntime = {
    start(directory) {
      const worker: MotionWorker = {
        directory, idle: false, busy: false, lastUsed: 0, close: vi.fn(() => Promise.resolve()),
        call(name, args) {
          calls.push(name)
          return Promise.resolve({ projectId: args['projectId'], job: { state: 'pending' }, name })
        },
      }
      workers.push(worker)
      return worker
    },
    assertProject: vi.fn(), saving: () => false, close: vi.fn(), expire: vi.fn(), heartbeat: vi.fn(),
    open: () => Promise.resolve({ key: randomUUID(), url: 'http://localhost' }),
  }
  const app = Fastify()
  await app.register(motionRoutes, { runtime })
  cleanups.push(() => app.close())
  const session = { cwd, provider: 'pi', sessionId: 'first' }
  const send = (name: string, args: object, owner = session) => app.inject({
    url: '/api/sandbox/motion/call', method: 'POST', payload: { session: owner, name, args },
  })
  return { app, cwd, workers, runtime, session, send, calls }
}

it('serves just the bundled template posters without starting a worker', async () => {
  const { app, workers } = await fixture()
  const poster = (id: string) => app.inject({ url: '/api/sandbox/motion/templates/' + id + '/poster' })
  for (const id of motionTools.get_template.schema.shape.templateId.options) {
    const res = await poster(id)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('image/jpeg')
    expect(res.rawPayload.readUInt16BE()).toBe(0xffd8)
  }
  expect((await poster('missing')).statusCode).toBe(400)
  expect((await poster('..%2F..%2F')).statusCode).toBe(400)
  expect(workers).toHaveLength(0)
})

it('checks saved video projects without recreating missing directories or starting a worker', async () => {
  const { app, cwd, session, workers } = await fixture()
  const projectId = randomUUID()
  const standalone = { provider: 'standalone', cwd }
  const check = (scope: object, id: string = projectId) => app.inject({
    url: '/api/sandbox/motion/exists', method: 'POST', payload: { session: scope, projectId: id },
  })
  expect((await check(standalone)).json()).toEqual({ exists: false })
  await expect(stat(join(cwd, '.motion'))).rejects.toMatchObject({ code: 'ENOENT' })
  const directory = join(cwd, '.motion/standalone')
  const project = join(directory, 'projects', projectId)
  await mkdir(project, { recursive: true })
  await writeFile(join(directory, 'projects.json'), JSON.stringify({ projects: [{ id: projectId, title: 'Test' }] }))
  expect((await check(standalone)).json()).toEqual({ exists: false })
  await writeFile(join(project, 'index.html'), 'Test')
  expect((await check(standalone)).json()).toEqual({ exists: true })
  expect((await check(session)).json()).toEqual({ exists: false })
  expect((await check({ ...standalone, cwd: join(cwd, 'missing') })).json()).toEqual({ exists: false })
  expect((await check(standalone, '..')).statusCode).toBe(400)
  expect(workers).toHaveLength(0)
})

it('offers templates before directory selection and separates independent projects from native MCP sessions', async () => {
  const { app, workers, cwd, session } = await fixture()
  const templates = await app.inject({ url: '/api/sandbox/motion/templates' })
  expect(templates.json<{ templates: object[] }>().templates).toHaveLength(4)
  expect(workers).toHaveLength(0)
  const list = (scope: object, source?: string) => app.inject({
    url: '/api/sandbox/motion/call', method: 'POST', payload: { session: scope, source, name: 'get_project', args: {} },
  })
  const standalone = { provider: 'standalone', cwd }
  expect((await list(standalone, 'mcp')).statusCode).toBe(400)
  expect((await list({ ...standalone, sessionId: 'first' })).statusCode).toBe(400)
  expect((await list(standalone)).statusCode).toBe(200)
  expect((await list(session)).statusCode).toBe(200)
  expect(workers).toHaveLength(2)
  expect(workers[0]?.directory).toMatch(/\.motion\/standalone$/u)
  expect(workers[1]?.directory).toMatch(/\.motion\/pi\/first$/u)
  expect((await list({ ...standalone, cwd: workers[1]?.directory })).statusCode).toBe(400)
})

it('reaps idle editors, keeps active renders and ignores late seat releases without respawning', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    const { app, session, send, workers } = await fixture()
    await send('list_templates', {})
    await send('export_request', { projectId: randomUUID(), requestId: 'render', versionId: randomUUID(), expectedRevision: '0'.repeat(64) },
      { ...session, sessionId: 'rendering' })
    expect(workers).toHaveLength(2)
    const closes = workers.map(worker => vi.spyOn(worker, 'close'))
    for (const worker of workers) Object.defineProperty(worker, 'idle', { value: true })
    vi.advanceTimersByTime(60_000)
    expect(closes[0]).toHaveBeenCalledOnce()
    expect(closes[1]).not.toHaveBeenCalled()
    const seat = (release: boolean) => app.inject({ url: '/api/sandbox/motion/seat', method: 'POST',
      payload: { session, key: randomUUID(), saving: false, release } })
    expect((await seat(true)).statusCode).toBe(200)
    expect((await seat(false)).statusCode).toBe(400)
    expect(workers).toHaveLength(2)
  } finally { vi.useRealTimers() }
})

it('shares the capture and export budget across sessions and releases it after a failed inspection', async () => {
  const { send, workers, session } = await fixture()
  const projectId = randomUUID()
  const other = { ...session, sessionId: 'other' }
  const job = { projectId, requestId: 'render', versionId: randomUUID(), expectedRevision: '0'.repeat(64) }
  await send('get_project', {})
  const worker = workers[0]
  if (!worker) throw new Error('Missing worker')
  const duringCapture: number[] = []
  vi.spyOn(worker, 'call').mockImplementationOnce(async () => {
    duringCapture.push((await send('review', { projectId }, other)).statusCode)
    duringCapture.push((await send('export_request', job, other)).statusCode)
    throw new Error('SNAPSHOT_FAILED')
  })
  expect((await send('snapshot', { projectId, seconds: 2 })).statusCode).toBe(400)
  expect(duringCapture).toEqual([409, 409])
  expect((await send('export_request', job, other)).statusCode).toBe(200)
  expect((await send('validate', { projectId })).statusCode).toBe(409)
  expect((await send('diagnose', { projectId, exportJobId: randomUUID() }, other)).statusCode).toBe(200)
})

it('rejects invalid inspection requests and ambiguous edits before worker startup', async () => {
  const { send, workers } = await fixture()
  const projectId = randomUUID()
  expect((await send('review', { projectId, times: Array.from({ length: 10 }, (_, i) => i) })).statusCode).toBe(400)
  expect((await send('review', { projectId, sourcePath: '/private/movie.mp4' })).statusCode).toBe(400)
  expect((await send('snapshot', { projectId, seconds: -1 })).statusCode).toBe(400)
  expect((await send('diagnose', { projectId })).statusCode).toBe(400)
  expect((await send('edit_project', { projectId, requestId: 'r', expectedVersionId: randomUUID(), expectedRevision: '0'.repeat(64),
    files: [{ path: 'index.html', content: 'a', replacements: [{ oldText: 'b', newText: 'c' }] }] })).statusCode).toBe(400)
  expect(workers).toHaveLength(0)
})

it('offers only local tools and binds SDK and Pi launches without changing the global environment', async () => {
  const spec = testRunSpec({ cwd: '/tmp', enabledPluginIds: ['openmotion'] })
  const options = await resolveClaudeQueryOptions(spec)
  expect(options.sessionId).toBeTruthy()
  expect(options.mcpServers?.['openmotion']).toMatchObject({ env: {
    PRIVA_PLUGIN_SESSION: JSON.stringify({ provider: 'claude', sessionId: options.sessionId, cwd: spec.cwd }),
  } })
  const session = { provider: 'pi', sessionId: 'second', cwd: spec.cwd }
  expect(enabledPluginMcpServers(['openmotion'], session)[0]?.env['PRIVA_PLUGIN_SESSION']).toEqual(JSON.stringify(session))
  expect(enabledPluginMcpServers(['openmotion'])[0]?.env['PRIVA_PLUGIN_SESSION']).toBeUndefined()
  expect(Object.keys(motionTools)).toHaveLength(15)
})

it('scopes workers by provider and session, even with identical cwd', async () => {
  const { send, session, workers } = await fixture()
  const projectId = randomUUID()
  expect((await send('open_preview', { projectId })).statusCode).toBe(200)
  expect((await send('get_project', {})).statusCode).toBe(200)
  expect(workers).toHaveLength(1)
  for (const owner of [{ ...session, sessionId: 'second' }, { ...session, provider: 'claude' }]) {
    expect((await send('get_project', {}, owner)).statusCode).toBe(200)
  }
  expect(new Set(workers.map(worker => worker.directory)).size).toBe(3)
})

it('rejects cloud actions, nested session overrides, unowned paths and symlinks', async () => {
  const { send, cwd, workers, session } = await fixture()
  expect((await send('media_use', {})).statusCode).toBe(400)
  expect((await send('get_project', { sessionId: 'another' })).statusCode).toBe(400)
  expect((await send('open_preview', { projectId: randomUUID(), target: 'providers' })).statusCode).toBe(400)
  expect((await send('get_project', {}, { ...session, sessionId: '..' })).statusCode).toBe(400)
  await mkdir(join(cwd, '.private'))
  await writeFile(join(cwd, '.private/hidden.mp4'), 'private')
  await symlink(join(cwd, '.private/hidden.mp4'), join(cwd, 'alias.mp4'))
  expect((await send('import_assets', { projectId: randomUUID(), requestId: 'import', items: [{ itemId: 'a', sourcePath: 'alias.mp4' }] })).statusCode).toBe(400)
  await symlink(join(cwd, '.private'), join(cwd, '.motion'))
  expect((await send('list_templates', {})).statusCode).toBe(400)
  expect(workers).toHaveLength(0)
})

it('guards pending manual edits, deduplicates exports and limits concurrent renders across sessions', async () => {
  const { send, session, calls, runtime } = await fixture()
  const args = { projectId: randomUUID(), requestId: 'export', versionId: randomUUID(), expectedRevision: '0'.repeat(64) }
  vi.spyOn(runtime, 'saving').mockReturnValueOnce(true)
  expect((await send('export_request', args)).statusCode).toBe(409)
  expect((await send('export_request', args)).statusCode).toBe(200)
  expect((await send('export_request', args)).statusCode).toBe(200)
  expect(calls).toEqual(['export_request'])
  expect((await send('export_request', args, { ...session, sessionId: 'second' })).statusCode).toBe(409)
})

it('limits project management to the workbench and requires confirmation and a quiescent editor to delete', async () => {
  const { app, session, send, runtime, calls, workers } = await fixture()
  const assertProject = vi.spyOn(runtime, 'assertProject')
  const expire = vi.spyOn(runtime, 'expire')
  const key = randomUUID()
  const projectId = randomUUID()
  const data = { key, session, projectId, expectedTitle: 'Draft' }
  const manage = (route: string, extra: object) => app.inject({
    url: '/api/sandbox/motion/' + route, method: 'POST', payload: { ...data, ...extra },
  })
  expect((await send('delete_project', { projectId, confirmed: true })).statusCode).toBe(400)
  expect((await send('rename_project', { projectId, title: 'Other' })).statusCode).toBe(400)
  expect((await manage('rename', { title: '' })).statusCode).toBe(400)
  expect((await manage('delete', {})).statusCode).toBe(400)
  expect((await manage('delete', { confirmed: false })).statusCode).toBe(400)
  expect((await manage('delete', { confirmed: true, projectId: '../other' })).statusCode).toBe(400)
  expect((await manage('delete', { confirmed: true, title: 'Other' })).statusCode).toBe(400)
  expect(workers).toHaveLength(0)
  expect((await manage('rename', { title: 'Other' })).statusCode).toBe(200)
  expect(assertProject).toHaveBeenCalledWith(workers[0], key, projectId)
  vi.spyOn(runtime, 'saving').mockReturnValueOnce(true)
  expect((await manage('delete', { confirmed: true })).statusCode).toBe(409)
  await send('export_request', { projectId, requestId: 'render', versionId: randomUUID(), expectedRevision: '0'.repeat(64) })
  expect((await manage('delete', { confirmed: true })).statusCode).toBe(409)
  expect(expire).not.toHaveBeenCalled()
  const other = randomUUID()
  expect((await manage('delete', { confirmed: true, projectId: other })).statusCode).toBe(200)
  expect(expire).toHaveBeenCalledWith(workers[0], other)
  expect(calls).toEqual(['rename_project', 'export_request', 'delete_project'])
})
