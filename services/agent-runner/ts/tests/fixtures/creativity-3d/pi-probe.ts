// Real Pi extension registration and tool calls. No provider or model needed.
import assert from 'node:assert/strict'
import os from 'node:os'
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { z } from 'zod'
import { creativityTools } from '../../../src/core/plugin/creativity-3d-tools.js'
import { WHITEBOARD_ENDPOINT_ENV } from '../../../src/core/tool/whiteboard.js'
import { ComputerActivity } from '../../../src/harness/desktop-app/computer-activity.js'
import { editor, takeEditor } from '../application-control/takeover.js'
import { desktopRoutes } from '../../../src/transport/http/route/application-control.js'

const root = await realpath(await mkdtemp(join(os.tmpdir(), 'priva-pi-creativity-')))
os.homedir = () => root
syncBuiltinESMExports()
const agentDir = join(root, 'agent')
const cwd = join(root, 'workspace')
process.env['PI_CODING_AGENT_DIR'] = agentDir
await mkdir(cwd)
await mkdir(agentDir)
const api = Fastify()
await api.register(websocket)
const computerActivity = new ComputerActivity()
await api.register(desktopRoutes, { allowedOrigins: [], worker: editor, computerActivity })
try {
  const url = await api.listen({ host: '127.0.0.1', port: 0 })
  const endpoint = join(root, 'endpoint.json')
  await writeFile(endpoint, JSON.stringify({ url }))
  process.env[WHITEBOARD_ENDPOINT_ENV] = endpoint
  const { SettingsManager, createAgentSession, SessionManager } = await import('@earendil-works/pi-coding-agent')
  const { createPiResourceLoader } = await import('../../../src/provider/pi/pi-resource-loader.js')
  const sessionManager = SessionManager.inMemory(cwd)
  const settingsManager = SettingsManager.create(cwd, agentDir)
  const sessionId = sessionManager.getSessionId()
  const resourceLoader = await createPiResourceLoader(cwd, agentDir, settingsManager, undefined, [], [], ['creativity-3d'], sessionId)
  const skill = resourceLoader.getSkills().skills.find(s => s.name === 'creativity-3d')
  assert.ok(skill)
  assert.ok(resourceLoader.getSkills().skills.some(item => item.name === 'application-control'))
  for (const file of ['viewer', 'blender', 'freecad']) {
    assert.ok((await stat(join(skill.baseDir, 'references', file + '.md'))).isFile())
  }
  const { session } = await createAgentSession({ cwd, agentDir, settingsManager, resourceLoader, sessionManager })
  try {
    await session.bindExtensions({ mode: 'rpc' })
    const prefix = 'mcp__creativity_3d__creativity_3d_'
    const tools = () => session.agent.state.tools.filter(tool => tool.name.startsWith(prefix))
    const expected = Object.keys(creativityTools).map(name => prefix + name).sort()
    const deadline = Date.now() + 30_000
    const desktop = () => session.agent.state.tools.filter(tool => tool.name.startsWith('mcp__application_control__'))
    while ((tools().length < expected.length || desktop().length < 6) && Date.now() < deadline) await pause(50)
    assert.deepEqual(desktop().map(tool => tool.name).sort(), ['act', 'close', 'list', 'observe', 'open', 'status'].map(name => 'mcp__application_control__application_control_' + name))
    const status = desktop().find(tool => tool.name.endsWith('_status'))
    assert.ok(status)
    const response = await status.execute('pi-desktop-status', {})
    assert.ok(response.content[0]?.type === 'text')
    assert.deepEqual(JSON.parse(response.content[0].text), { active: null, computerActive: false })
    assert.deepEqual(await session.extensionRunner.emitContext([]), [])
    computerActivity.toolStarted('pi:' + sessionId, 'mcp__cua_repl__js')
    const desktopContext = JSON.stringify(await session.extensionRunner.emitContext([]))
    assert.match(desktopContext, /cua_repl/u)
    assert.match(desktopContext, /Google Chrome/u)
    const release = await takeEditor(api, url, { provider: 'pi', sessionId, cwd })
    const held = await session.extensionRunner.emitContext([])
    assert.match(JSON.stringify(held), /The user has taken control/u)
    assert.match(JSON.stringify(held), /Do not retry, open another copy or switch to Computer Use/u)
    await release()
    assert.match(JSON.stringify(await session.extensionRunner.emitContext([])), /user has returned control/u)
    assert.deepEqual(tools().map(tool => tool.name).sort(), expected)
    const call = async (name: string, args: object): Promise<unknown> => {
      const tool = tools().find(tool => tool.name === prefix + name)
      assert.ok(tool)
      const result = await tool.execute('pi-' + name, args)
      const block = result.content[0]
      assert.ok(block?.type === 'text')
      return JSON.parse(block.text) as unknown
    }
    const created = z.object({ projectId: z.uuid(), revision: z.number() }).parse(
      await call('create_project', { requestId: 'first', title: 'Fixture', template: 'blank' }))
    assert.equal(created.revision, 1)
    const preview = z.object({ projectId: z.uuid() }).parse(await call('open_preview', { projectId: created.projectId }))
    assert.equal(preview.projectId, created.projectId)
    assert.ok((await stat(join(cwd, '.creativity-3d', 'pi', sessionId, created.projectId, 'manifest.json'))).isFile())
    console.log('Pi skill, ' + String(expected.length) + ' tools, session-bound project and preview OK')
  } finally {
    await session.abort()
    await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    session.dispose()
  }
} finally {
  await api.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
}
