// Discover and call the plugin in a real Pi session without any model traffic.
import assert from 'node:assert/strict'
import os from 'node:os'
import { syncBuiltinESMExports } from 'node:module'
import { mkdir, mkdtemp, realpath, rm, writeFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import Fastify from 'fastify'
import { WHITEBOARD_ENDPOINT_ENV } from '../../../src/core/tool/whiteboard.js'
import { StudioGateway } from '../../../src/infrastructure/motion/studio-gateway.js'
import { motionRoutes } from '../../../src/transport/http/route/motion.js'

const root = await realpath(await mkdtemp(join(os.tmpdir(), 'priva-pi-motion-')))
os.homedir = () => root
syncBuiltinESMExports()
const agentDir = join(root, 'agent')
const cwd = join(root, 'workspace')
process.env['PI_CODING_AGENT_DIR'] = agentDir
await mkdir(cwd)
await mkdir(agentDir)
const api = Fastify()
await api.register(motionRoutes, { runtime: new StudioGateway() })
const url = await api.listen({ host: '127.0.0.1', port: 0 })
const endpoint = join(root, 'endpoint.json')
await writeFile(endpoint, JSON.stringify({ url }))
process.env[WHITEBOARD_ENDPOINT_ENV] = endpoint

try {
  const { SettingsManager, createAgentSession, SessionManager } = await import('@earendil-works/pi-coding-agent')
  const { createPiResourceLoader } = await import('../../../src/provider/pi/pi-resource-loader.js')
  const sessionManager = SessionManager.inMemory(cwd)
  const settingsManager = SettingsManager.create(cwd, agentDir)
  const resourceLoader = await createPiResourceLoader(cwd, agentDir, settingsManager, undefined, [], [], ['openmotion'], sessionManager.getSessionId())
  const video = resourceLoader.getSkills().skills.find(skill => skill.name === 'openmotion')
  assert.ok(video)
  for (const asset of ['references/direction.md', 'references/editing.md', 'references/delivery.md', 'references/scene.html']) {
    assert.ok((await stat(join(video.baseDir, asset))).isFile())
  }
  const { session } = await createAgentSession({ cwd, agentDir, settingsManager, resourceLoader, sessionManager })
  try {
    await session.bindExtensions({ mode: 'rpc' })
    const tools = () => session.agent.state.tools.filter(tool => tool.name.startsWith('mcp__openmotion__'))
    const deadline = Date.now() + 30_000
    while (tools().length < 15 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(tools().length, 15)
    const create = tools().find(tool => tool.name.endsWith('openmotion_create_project'))
    assert.ok(create)
    const result = await create.execute('motion-pi', { requestId: 'probe', requirements: 'Motion study', title: 'Blank' })
    const content = result.content[0]
    assert.equal(content?.type, 'text')
    const data = JSON.parse(content.text) as { projectId: string }
    assert.ok(data.projectId, content.text)
    const capture = tools().find(tool => tool.name.endsWith('openmotion_snapshot'))
    assert.ok(capture)
    const frame = await capture.execute('motion-snapshot', { projectId: data.projectId, seconds: 0 })
    assert.equal(frame.content[0]?.type, 'text')
    assert.equal(frame.content[1]?.type, 'image')
    const folder = join(cwd, '.motion', 'pi', sessionManager.getSessionId(), 'projects', data.projectId)
    assert.ok((await stat(join(folder, 'index.html'))).isFile())
    const post = (route: string, body: object) => api.inject({
      url: '/api/sandbox/motion/' + route, method: 'POST', headers: { origin: 'http://localhost' },
      payload: { ...body, session: { cwd, sessionId: sessionManager.getSessionId(), provider: 'pi' } },
    })
    const opened = await post('open', { projectId: data.projectId })
    assert.equal(opened.statusCode, 200, opened.body)
    const { key } = opened.json<{ key: string }>()
    const removed = await post('delete', { projectId: data.projectId, key, expectedTitle: 'Blank', confirmed: true })
    assert.equal(removed.statusCode, 200, removed.body)
    assert.deepEqual(removed.json(), { projectId: data.projectId, selectedProjectId: null })
    await assert.rejects(stat(folder), { code: 'ENOENT' })
    assert.equal((await post('seat', { key, saving: false, release: false })).statusCode, 400)
    const empty = await post('call', { name: 'get_project', args: {} })
    assert.deepEqual(empty.json<{ projects: unknown[] }>().projects, [])
    const next = await post('call', { name: 'create_project', args: { requestId: 'next', requirements: 'New study', title: 'Next' } })
    assert.equal(next.statusCode, 200, next.body)
    const reopened = await post('open', { projectId: next.json<{ projectId: string }>().projectId })
    assert.equal(reopened.statusCode, 200, reopened.body)
    console.log('PASS: Pi skill, 15 MCP tools, native image, Studio access, last-project deletion, seat expiry and reopening')
  } finally {
    await session.abort()
    await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    session.dispose()
  }
} finally {
  await api.close()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
