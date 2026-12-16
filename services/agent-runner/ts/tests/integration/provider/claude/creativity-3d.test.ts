import { query } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { creativityTools } from '../../../../src/core/plugin/creativity-3d-tools.js'
import { WHITEBOARD_ENDPOINT_ENV } from '../../../../src/core/tool/whiteboard.js'
import { ComputerActivity } from '../../../../src/harness/desktop-app/computer-activity.js'
import { resolveBundledClaudeExecutable } from '../../../../src/provider/claude/claude-executable.js'
import { ClaudeRuntime } from '../../../../src/provider/claude/claude-runtime.js'
import { desktopRoutes } from '../../../../src/transport/http/route/application-control.js'
import { modelMessage, type ModelRequest } from '../../../fixtures/terminal/claude-tui-fixture.js'
import { editor, takeEditor } from '../../../fixtures/application-control/takeover.js'
import { testRunSpec } from '../../../support/run-spec.js'

it.skipIf(!resolveBundledClaudeExecutable())('offers 3D Creativity in a Claude SDK turn and reports successful preview navigation', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'claude-creativity-')))
  const config = join(cwd, 'config')
  await mkdir(config)
  const sessionId = randomUUID()
  const app = Fastify()
  await app.register(websocket)
  const computerActivity = new ComputerActivity()
  await app.register(desktopRoutes, { allowedOrigins: [], worker: editor, computerActivity })
  computerActivity.toolStarted('claude:' + sessionId, 'mcp__cua_repl__js')
  const prefix = 'mcp__creativity_3d__creativity_3d_'
  const streamingPrefix = 'mcp__application_control__application_control_'
  const offered = new Set<string>()
  const completed: string[] = []
  let skill = false
  let streamingSkill = false
  let phase = 0
  let baseUrl = ''
  let takeoverNotice = false
  let desktopNotice = false
  let hostToolVisible = false
  let projectId: string | undefined
  app.post('/v1/messages/count_tokens', () => ({ input_tokens: 10 }))
  app.post('/v1/messages', async (request, reply) => {
    const body = request.body as ModelRequest
    const requestText = JSON.stringify(body)
    if (!phase && requestText.includes('Local Computer Use is active')) desktopNotice = true
    if (requestText.includes('The user has taken control. Stop all app input')) takeoverNotice = true
    if (body.tools?.some(tool => tool['name'] === 'mcp__application_control__application_control_context')) hostToolVisible = true
    if (requestText.includes('creativity-3d:creativity-3d')) skill = true
    if (requestText.includes('application-control:application-control')) streamingSkill = true
    for (const tool of body.tools ?? []) {
      const name = String(tool['name'])
      if (name.startsWith(prefix) || name.startsWith(streamingPrefix)) offered.add(name)
    }
    if (!phase && offered.has(prefix + 'create_project')) {
      phase++
      return modelMessage(body, reply, [{ type: 'tool_use', id: 'new-model', name: prefix + 'create_project',
        input: { requestId: 'new', title: 'Test scene', template: 'blank' } }], 'create')
    }
    if (phase === 1) {
      for (const message of body.messages) {
        if (!Array.isArray(message.content)) continue
        const result = message.content.find(item => item['tool_use_id'] === 'new-model')
        if (!result) continue
        const content = result['content']
        const text = typeof content === 'string' ? content : z.array(z.object({ text: z.string() })).parse(content)[0]?.text
        projectId = z.object({ projectId: z.uuid() }).parse(JSON.parse(text ?? '')).projectId
        phase++
        await takeEditor(app, baseUrl, { provider: 'claude', cwd, sessionId })
        return modelMessage(body, reply, [{ type: 'tool_use', id: 'show', name: prefix + 'open_preview', input: { projectId } }], 'show')
      }
    }
    return modelMessage(body, reply, [{ type: 'text', text: 'OK' }], 'done')
  })
  let runtime: ClaudeRuntime | undefined
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 32_000)
  try {
    baseUrl = await app.listen({ host: '127.0.0.1', port: 0 })
    const endpoint = join(cwd, 'endpoint.json')
    await writeFile(endpoint, JSON.stringify({ url: baseUrl }))
    vi.stubEnv(WHITEBOARD_ENDPOINT_ENV, endpoint)
    const spec = testRunSpec({ cwd, model: 'claude-sonnet-4-6', baseUrl, authToken: 'fixture-token',
      promptSuggestions: false, enabledPluginIds: ['creativity-3d'] })
    runtime = new ClaudeRuntime(spec, { kind: 'new', provider: 'claude', sessionId }, config,
      args => query({ ...args, options: { ...args.options, persistSession: false, strictMcpConfig: true, env: {
        ...args.options.env, HOME: cwd, CLAUDE_CONFIG_DIR: config, ENABLE_TOOL_SEARCH: 'false',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      } } }))
    const failures: string[] = []
    for await (const event of runtime.run({ text: 'Create a blank 3D project and open its preview.' }, { signal: controller.signal })) {
      if (event.type === 'tool.completed' && event.ok) completed.push(event.name)
      if (event.type === 'run.failed' || event.type === 'error' || event.type === 'tool.completed' && !event.ok) {
        failures.push(JSON.stringify(event).slice(0, 300))
      }
    }
    expect(failures).toEqual([])
    expect(skill).toBe(true)
    expect(streamingSkill).toBe(true)
    expect(hostToolVisible).toBe(false)
    expect(desktopNotice).toBe(true)
    expect(takeoverNotice).toBe(true)
    expect(offered).toEqual(new Set([
      ...Object.keys(creativityTools).map(name => prefix + name),
      ...['list', 'open', 'status', 'close', 'observe', 'act'].map(name => streamingPrefix + name),
    ]))
    expect(completed).toEqual([prefix + 'create_project', prefix + 'open_preview'])
    expect((await stat(join(cwd, '.creativity-3d', 'claude', sessionId, String(projectId), 'manifest.json'))).isFile()).toBe(true)
  } finally {
    clearTimeout(timer)
    vi.unstubAllEnvs()
    await runtime?.release('dispose')
    await app.close()
    await rm(cwd, { recursive: true, force: true, maxRetries: 5 })
  }
}, 40000)
