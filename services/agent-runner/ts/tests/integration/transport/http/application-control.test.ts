import { once } from 'node:events'
import { WebSocket } from 'ws'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import websocket from '@fastify/websocket'
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { CreativityEngine } from '../../../../src/core/contract/creativity-3d.js'
import { appDefinition, type DesktopWorker } from '../../../../src/core/contract/desktop-app.js'
import { enabledPluginMcpServers } from '../../../../src/core/plugin/plugin-mcp.js'
import { WHITEBOARD_ENDPOINT_ENV } from '../../../../src/core/tool/whiteboard.js'
import { ComputerActivity } from '../../../../src/harness/desktop-app/computer-activity.js'
import { desktopRoutes } from '../../../../src/transport/http/route/application-control.js'

const native = '/api/sandbox/native-applications'
const local = '/api/sandbox/application-control/call'
const model = { id: randomUUID(), name: 'Box', dimensions: [1, 1, 1] as [number, number, number],
  position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number],
  scale: [1, 1, 1] as [number, number, number], bevel: 0, material: {} }

async function setup(computerPreview = true) {
  const cwd = await mkdtemp(join(tmpdir(), 'application-control-'))
  const session = { provider: 'pi', sessionId: randomUUID(), cwd }
  const scope = { provider: session.provider, sessionId: session.sessionId }
  const calls: string[] = []
  let copy = ''
  const worker: DesktopWorker & CreativityEngine = {
    available: () => Promise.resolve(true),
    catalog: () => Promise.resolve([
      { id: 'mousepad', name: 'Mousepad', description: 'Text', extensions: ['txt'], kind: 'file' },
      { id: 'chrome', name: 'Google Chrome', description: 'Browser', extensions: [], kind: 'file' },
      { id: 'blender', name: 'Blender', description: 'Scene', extensions: ['blend'], kind: 'project' },
      { id: 'freecad', name: 'FreeCAD', description: 'Solid', extensions: ['fcstd'], kind: 'project' },
    ]),
    connect: () => new Socket(),
    interact(command) {
      calls.push(command.action)
      return Promise.resolve({ width: 1280, height: 800, dialog: false,
        ax: command.action === 'observe' ? '42 entry Name' : '42 entry Updated',
        ...(command.screenshot ? { image: '/9j/2Q==' } : {}) })
    },
    async desktop({ action }, files) {
      calls.push(action)
      if (action === 'open' && files?.input) copy = await readFile(files.input, 'utf8')
      if (action === 'export' && files?.output) await writeFile(join(files.output, 'saved'), copy)
    },
    async run({ action, engine }, files) {
      calls.push(action)
      if (files.output) {
        await writeFile(join(files.output, engine === 'blender' ? 'source.blend' : 'source.FCStd'), action)
        await writeFile(join(files.output, engine === 'blender' ? 'preview.glb' : 'preview.step'), action)
      }
      return engine === 'blender' ? { objects: [model] } : {
        checks: { solids: 1, volume: 50, faces: 6, bounds: [[0, 0, 0], [1, 5, 10]], cylinders: [] },
      }
    },
  }
  const app = Fastify()
  await app.register(websocket)
  const computerActivity = new ComputerActivity()
  await app.register(desktopRoutes, { worker, allowedOrigins: [], computerActivity, computerPreview })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const endpoint = join(cwd, 'runner.json')
  await writeFile(endpoint, JSON.stringify({ url: origin }))
  const invoke = (name: string, args: object = {}, bound = session) =>
    app.inject({ method: 'POST', url: local, payload: { session: bound, name, args } })
  const browser = await app.inject({ method: 'POST', url: native + '/browser', headers: { origin, host: new URL(origin).host } })
  const headers = { origin, host: new URL(origin).host, cookie: String(browser.headers['set-cookie']).split(';')[0] ?? '', 'x-priva-tab': randomUUID() }
  const post = (path: string, payload: object) => app.inject({ method: 'POST', url: native + '/sessions' + path, payload, headers })
  return { app, session, scope, endpoint, invoke, post, calls, origin, headers, computerActivity, setCopy: (value: string) => { copy = value },
    cleanup: async () => { await app.close(); await rm(cwd, { recursive: true, force: true }) } }
}

const stream = z.object({ id: z.uuid(), epoch: z.number(), owner: z.string() })

async function nextStreamEvent(socket: WebSocket): Promise<unknown> {
  const message: unknown = (await once(socket, 'message'))[0]
  if (!Buffer.isBuffer(message)) throw new Error('Missing desktop event')
  return JSON.parse(message.toString()) as unknown
}

describe('Application Control', () => {
  it('reports only live local desktop activity in the same conversation, independently of app ownership', async () => {
    const { session, invoke, computerActivity, calls, cleanup } = await setup()
    const idle = { active: null, computerActive: false }
    try {
      const scope = session.provider + ':' + session.sessionId
      computerActivity.toolStarted(scope, 'mcp__registered_computers__js')
      expect((await invoke('status')).json()).toEqual(idle)
      computerActivity.toolStarted(scope, 'mcp__cua_repl__js')
      expect((await invoke('status')).json()).toEqual({ active: null, computerActive: true })
      expect(calls).toEqual([])

      // Explicitly requested Chrome can still use its own stream on an active desktop.
      const { id } = stream.parse((await invoke('open', { app: 'chrome' })).json())
      expect((await invoke('status')).json()).toMatchObject({ active: { id, app: 'chrome' }, computerActive: true })
      expect((await invoke('status', {}, { ...session, provider: 'claude' })).json()).toEqual(idle)
      const other = { ...session, sessionId: randomUUID() }
      expect((await invoke('status', {}, other)).json()).toEqual(idle)
      computerActivity.toolStarted(other.provider + ':' + other.sessionId, 'mcp__cua_repl__js')
      expect((await invoke('status', {}, other)).json()).toEqual({ active: null, computerActive: true })
      expect((await invoke('status')).json()).toMatchObject({ active: { id }, computerActive: false })
      computerActivity.close()
      expect((await invoke('status', {}, other)).json()).toEqual(idle)
      expect(calls).toEqual(['open'])
    } finally { await cleanup() }
  })

  it('shares desktop activity with the agent even when the computer preview is unavailable', async () => {
    const { session, scope, invoke, computerActivity, cleanup, origin, headers } = await setup(false)
    const socket = new WebSocket(origin.replace('http:', 'ws:') + native + '/events', { headers })
    try {
      computerActivity.toolStarted(session.provider + ':' + session.sessionId, 'mcp__cua_repl__js')
      await once(socket, 'open')
      socket.send(JSON.stringify(scope))
      expect(await nextStreamEvent(socket)).toEqual({ app: null, streams: {} })
      expect((await invoke('status')).json()).toEqual({ active: null, computerActive: true })
    } finally { socket.terminate(); await cleanup() }
  })

  it('reuses the temporary Chrome window without desktop activation or workspace files', async () => {
    const { invoke, calls, computerActivity, cleanup } = await setup()
    try {
      const { apps } = z.object({ apps: z.array(appDefinition) }).parse((await invoke('list', {})).json())
      expect(apps.find(app => app.id === 'chrome')).toMatchObject({ name: 'Google Chrome', extensions: [] })
      expect((await invoke('open', { app: 'chrome', file: 'index.html' })).statusCode).toBe(400)
      expect((await invoke('open', { app: 'chrome', args: ['--user-data-dir=/data'] })).statusCode).toBe(400)
      const { id, epoch } = stream.parse((await invoke('open', { app: 'chrome' })).json())
      expect((await invoke('open', { app: 'chrome' })).json()).toMatchObject({ id, name: 'Google Chrome' })
      expect((await invoke('observe', { id })).statusCode).toBe(200)
      const result = await invoke('act', { id, expectedEpoch: epoch, actions: [
        { type: 'key', key: 'l', modifiers: ['ctrl'] }, { type: 'type', text: 'https://example.com' }, { type: 'key', key: 'Return' },
      ] })
      expect(result.json()).toMatchObject({ id, epoch, ax: '42 entry Updated' })
      expect(result.json()).not.toHaveProperty('image')
      expect((await invoke('close', { id })).json()).toEqual({ closed: true })
      expect(calls).toEqual(['open', 'observe', 'act', 'release', 'quit', 'close'])
      expect(computerActivity.scope).toBeUndefined()
    } finally { await cleanup() }
  })

  it('publishes session indicators without sending another conversation’s app metadata', async () => {
    const { session, invoke, computerActivity, cleanup, origin, headers } = await setup()
    const socket = new WebSocket(origin.replace('http:', 'ws:') + native + '/events', { headers })
    const next = () => nextStreamEvent(socket)
    try {
      await once(socket, 'open')
      socket.send(JSON.stringify({ provider: session.provider, sessionId: 'different' }))
      expect(await next()).toEqual({ app: null, streams: {} })
      const opened = next()
      const { id } = stream.parse((await invoke('open', { app: 'mousepad' })).json())
      expect(await opened).toEqual({ app: null, streams: { application: session.sessionId } })
      const both = next()
      computerActivity.toolStarted(session.provider + ':different', 'mcp__cua_repl__js')
      expect(await both).toEqual({ app: null, streams: { application: session.sessionId, computer: 'different' } })
      const closed = next()
      await invoke('close', { id })
      expect(await closed).toEqual({ app: null, streams: { computer: 'different' } })
      const switched = next()
      computerActivity.toolStarted('claude:different', 'mcp__cua_repl__js_reset')
      expect(await switched).toEqual({ app: null, streams: {} })
    } finally { socket.terminate(); await cleanup() }
  })

  it('loads the resident stdio MCP without a selected plugin and binds it to one conversation', async () => {
    const { session, scope, app, endpoint, invoke, post, calls, cleanup, computerActivity } = await setup()
    const client = new Client({ name: 'application-control-test', version: '1' })
    try {
      const spec = enabledPluginMcpServers([], session).find(server => server.name === 'application_control')
      if (!spec) throw new Error('Resident server is missing')
      await client.connect(new StdioClientTransport({ command: spec.command, args: [...spec.args],
        env: { ...spec.env, [WHITEBOARD_ENDPOINT_ENV]: endpoint, PATH: process.env['PATH'] ?? '' } }))
      expect((await client.listTools()).tools.map(tool => tool.name).sort()).toEqual([
        'application_control_act', 'application_control_close', 'application_control_context', 'application_control_list',
        'application_control_observe', 'application_control_open', 'application_control_status',
      ])
      const result = await client.callTool({ name: 'application_control_open', arguments: { app: 'mousepad' } })
      const block = result.content[0]
      if (block?.type !== 'text' || result.isError) throw new Error(JSON.stringify(block))
      const { id, epoch } = stream.parse(JSON.parse(block.text))
      expect((await invoke('open', { app: 'mousepad' })).json()).toMatchObject({ id })
      expect(calls).toEqual(['open'])
      const context = async () => {
        const result = await client.callTool({ name: 'application_control_context', arguments: { event: 'PostToolBatch' } })
        const first = result.content[0]
        if (result.isError || first?.type !== 'text') throw new Error('Expected context')
        return JSON.parse(first.text) as unknown
      }
      expect(spec.hiddenTools).toContain('application_control_context')
      const args = { id, expectedEpoch: epoch, actions: [{ type: 'click', element: 42 }, { type: 'type', text: 'Updated' }] }
      expect((await invoke('act', args)).statusCode).toBe(409)
      const frame = await client.callTool({ name: 'application_control_observe', arguments: { id } })
      const metadata = z.object({ type: z.literal('text'), text: z.string() }).parse(frame.content[0])
      expect(JSON.parse(metadata.text)).toMatchObject({ id, epoch, width: 1280, height: 800 })
      expect(frame.content.slice(1)).toEqual([{ type: 'text', text: '42 entry Name' }])
      for (const actions of [[], Array.from({ length: 13 }, () => args.actions[0])]) {
        expect((await invoke('act', { ...args, actions })).statusCode).toBe(400)
      }
      for (const action of [{ type: 'key', key: 's --window 2' }, { type: 'click', x: 1280, y: 20 },
        { type: 'type', text: 'abc', display: ':99' }, { type: 'launch_app', app: 'browser' },
        { type: 'click', element: -1 }, { type: 'click', element: 42, x: 20, y: 30 }, { type: 'js', code: 'app.quit()' }]) {
        expect((await invoke('act', { ...args, actions: [...args.actions, action] })).statusCode).toBe(400)
      }
      const other = { ...session, sessionId: randomUUID() }
      expect((await invoke('observe', { id }, other)).statusCode).toBe(404)
      expect((await invoke('act', args, other)).statusCode).toBe(404)
      const updated = await client.callTool({ name: 'application_control_act', arguments: args })
      expect(updated.content.slice(1)).toEqual([{ type: 'text', text: '42 entry Updated' }])
      const visual = await client.callTool({ name: 'application_control_act', arguments: { ...args, screenshot: true } })
      expect(visual.content.slice(1)).toEqual([{ type: 'text', text: '42 entry Updated' },
        { type: 'image', data: '/9j/2Q==', mimeType: 'image/jpeg' }])
      expect(calls).toEqual(['open', 'observe', 'act', 'act'])
      expect(computerActivity.scope).toBeUndefined()
      expect((await invoke('status', {}, { ...session, provider: 'claude' })).json()).toEqual({ active: null, computerActive: false })
      expect((await invoke('close', { id }, { ...session, sessionId: randomUUID() })).statusCode).toBe(404)
      expect((await invoke('open', { app: 'mousepad', command: 'other' })).statusCode).toBe(400)
      expect((await app.inject({ method: 'POST', url: local, headers: { origin: 'http://localhost' } })).statusCode).toBe(403)
      expect((await post('/' + id + '/claim', { ...scope, sessionId: 'elsewhere' })).statusCode).toBe(404)
      expect((await post('/' + id + '/claim', scope)).json()).toMatchObject({ owner: 'agent' })
      const ticket = (mode: string, expectedEpoch: number) => post('/' + id + '/attachments', { mode, expectedEpoch })
      expect((await ticket('input', epoch)).statusCode).toBe(409)
      expect((await ticket('preview', epoch)).statusCode).toBe(200)
      expect((await ticket('watch', epoch)).statusCode).toBe(200)
      const hook = z.object({ hookSpecificOutput: z.object({ hookEventName: z.literal('PostToolBatch'), additionalContext: z.string() }) })
      const notice = async () => hook.parse(await context()).hookSpecificOutput.additionalContext
      expect(await notice()).toContain('mousepad')
      computerActivity.toolStarted(session.provider + ':' + session.sessionId, 'mcp__cua_repl__js')
      const both = await notice()
      expect(both).toContain('mousepad')
      expect(both).toContain('Stay in this exact stream')
      expect(both).toContain('cua_repl')
      expect(both).not.toContain('Chromium')
      expect(await context()).toEqual({})
      const held = stream.parse((await post('/' + id + '/control', { requestId: randomUUID(), action: 'take', expectedEpoch: epoch })).json())
      const taken = await notice()
      expect(taken).toContain('The user has taken control')
      expect(taken).toContain('Do not retry, open another copy or switch to Computer Use')
      expect((await invoke('act', { ...args, expectedEpoch: held.epoch })).statusCode).toBe(409)
      await post('/' + id + '/control', { requestId: randomUUID(), action: 'renew', expectedEpoch: held.epoch })
      expect(await context()).toEqual({})
      expect((await ticket('preview', held.epoch)).statusCode).toBe(409)
      expect((await ticket('watch', held.epoch)).statusCode).toBe(409)
      expect((await ticket('input', held.epoch)).statusCode).toBe(200)
      expect((await invoke('close', { id })).statusCode).toBe(409)
      await post('/' + id + '/control', { requestId: randomUUID(), action: 'release', expectedEpoch: held.epoch })
      expect(await notice()).toContain('returned control')
      expect((await invoke('act', args)).statusCode).toBe(409)
      expect((await invoke('close', { id })).json()).toEqual({ closed: true })
      const desktop = await notice()
      expect(desktop).toContain('cua_repl')
      expect(desktop).toContain('desktop Chromium')
      expect(desktop).toContain('Google Chrome')
      expect(desktop).not.toContain(id)
      expect(await context()).toEqual({})
      computerActivity.close()
      expect(await notice()).toContain('No active')
      expect(await context()).toEqual({})
    } finally { await client.close(); await cleanup() }
  })

  it('limits file staging, requires explicit writeback and never overwrites a changed original', async () => {
    const { invoke, post, session, scope, cleanup, setCopy } = await setup()
    const path = join(session.cwd, 'notes.txt')
    try {
      await writeFile(path, '')
      await symlink(path, join(session.cwd, 'linked.txt'))
      for (const file of ['../notes.txt', path, 'linked.txt', '.git/config.txt', 'notes.png']) {
        expect((await invoke('open', { app: 'mousepad', file })).statusCode).toBe(400)
      }
      const { id, epoch } = stream.parse((await invoke('open', { app: 'mousepad', file: 'notes.txt' })).json())
      await post('/' + id + '/claim', scope)
      setCopy('changed')
      expect((await invoke('close', { id })).statusCode).toBe(400)
      expect(await readFile(path, 'utf8')).toBe('')
      const save = (expectedEpoch: number) => post('/' + id + '/checkpoints', { publish: true, expectedEpoch, requestId: randomUUID() })
      const saved = stream.parse((await save(epoch)).json())
      expect(await readFile(path, 'utf8')).toBe('changed')
      await writeFile(path, 'external')
      setCopy('later')
      expect((await save(saved.epoch)).statusCode).toBe(409)
      expect(await readFile(path, 'utf8')).toBe('external')
      expect((await invoke('status')).json()).toMatchObject({ active: { id } })
    } finally { await cleanup() }
  })

  it.each(['blender', 'freecad'])('uses one %s process for agent, workbench and project checkpoints', async editor => {
    const { app, invoke, post, session, calls, cleanup } = await setup()
    try {
      const result = await invoke('open', { app: editor })
      const opened = stream.extend({ projectId: z.uuid(), sourceId: z.uuid(), versionId: z.uuid() }).parse(result.json())
      const { projectId, sourceId, versionId, id, epoch } = opened
      const preview = await app.inject({ method: 'POST', url: '/api/sandbox/creativity-3d/call',
        payload: { session, source: 'mcp', name: 'open_preview', args: { projectId, sourceId, mode: 'desktop',
          space: editor === 'blender' ? 'studio' : 'cad', reason: 'Review the model' } } })
      expect(preview.json()).toMatchObject({ app: { id } })
      const manual = await post('', { session, app: editor, projectId, sourceId, expectedVersionId: versionId,
        expectedRevision: 1, requestId: randomUUID() })
      expect(manual.json()).toMatchObject({ id, epoch })
      expect(calls.filter(action => action === 'open')).toHaveLength(1)
      const held = stream.parse((await post('/' + id + '/control', { requestId: randomUUID(), action: 'take', expectedEpoch: epoch })).json())
      const released = await post('/' + id + '/control', { requestId: randomUUID(), action: 'release', expectedEpoch: held.epoch })
      expect(released.json()).toMatchObject({ id, owner: 'agent' })
      expect(z.object({ draftId: z.uuid() }).safeParse(released.json()).success).toBe(true)
      const artifacts = join(session.cwd, '.creativity-3d', session.provider, session.sessionId, projectId, 'artifacts')
      const before = await readdir(artifacts)
      const heldAgain = stream.parse((await post('/' + id + '/control', {
        requestId: randomUUID(), action: 'take', expectedEpoch: stream.parse(released.json()).epoch,
      })).json())
      const replaced = await post('/' + id + '/control', { requestId: randomUUID(), action: 'release', expectedEpoch: heldAgain.epoch })
      const after = await readdir(artifacts)
      expect(after).toHaveLength(2)
      expect(after.filter(id => before.includes(id))).toHaveLength(1)
      const saved = await post('/' + id + '/checkpoints', { expectedEpoch: stream.parse(replaced.json()).epoch, publish: true, requestId: randomUUID() })
      expect(saved.json()).toMatchObject({ id, owner: 'agent', projectId })
      expect(z.object({ versionId: z.uuid() }).parse(saved.json()).versionId).not.toBe(versionId)
      expect(calls.filter(action => action === 'checkpoint')).toHaveLength(3)
    } finally { await cleanup() }
  })
})
