import { readFile } from 'node:fs/promises'
import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { motionSession, motionTools } from '../../core/plugin/motion-tools.js'
import { WHITEBOARD_ENDPOINT_ENV } from '../../core/tool/whiteboard.js'
import { errorMessage } from '../../core/util/errors.js'
import { readClaudeTerminalState } from '../claude/terminal/claude-terminal-hooks.js'
import { motionContent } from './motion-context.js'

const server = new McpServer({ name: 'openmotion', version: '1.0.0' }, {
  instructions: 'Prefer the OpenMotion skill and tools for video work. Use validate, review or snapshot before delivery and diagnose for export issues. Default to open_preview. Export only when requested. Explain gaps before using external tools. Never bypass project or version controls.',
})
const launch = motionSession.extend({ sessionId: z.string(), terminalDir: z.string().optional() })

async function binding() {
  const { provider, sessionId, cwd, terminalDir } = launch.parse(JSON.parse(process.env['PRIVA_PLUGIN_SESSION'] ?? '{}'))
  const state = terminalDir ? await readClaudeTerminalState(terminalDir) : undefined
  return motionSession.parse({ provider, sessionId: state?.sessionId ?? sessionId, cwd: state?.cwd ?? cwd })
}

for (const [name, tool] of Object.entries(motionTools)) {
  const inputSchema: z.ZodObject = tool.schema
  server.registerTool('openmotion_' + name, { description: tool.description, inputSchema }, async (args, request) => {
    try {
      const endpoint = process.env[WHITEBOARD_ENDPOINT_ENV]
      if (!endpoint) throw new Error('OpenMotion requires a running Priva Runner')
      const { url } = z.object({ url: z.url() }).parse(JSON.parse(await readFile(endpoint, 'utf8')))
      const target = new URL('/api/sandbox/motion/call', url)
      if (target.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(target.hostname)) throw new Error('Expected a local Runner')
      const response = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session: await binding(), name, args, source: 'mcp' }),
        signal: AbortSignal.any([request.mcpReq.signal, AbortSignal.timeout(150_000)]) })
      return { content: motionContent(name, args, await response.json(), response.ok), isError: !response.ok }
    } catch (error) {
      return { content: [{ type: 'text', text: errorMessage(error) }], isError: true }
    }
  })
}
await server.connect(new StdioServerTransport())
