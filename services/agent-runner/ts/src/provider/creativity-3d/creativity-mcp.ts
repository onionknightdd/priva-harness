import { readFile } from 'node:fs/promises'
import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { creativitySession, creativityTools } from '../../core/plugin/creativity-3d-tools.js'
import { WHITEBOARD_ENDPOINT_ENV } from '../../core/tool/whiteboard.js'
import { errorMessage } from '../../core/util/errors.js'
import { readClaudeTerminalState } from '../claude/terminal/claude-terminal-hooks.js'

const server = new McpServer({ name: 'creativity-3d', version: '1.0.0' }, {
  instructions: 'Use the creativity-3d skill. Resolve versioned selections, inspect dependencies and validate drafts before applying. Use open_preview to show results. Use application_control_observe and application_control_act for the same native window. Stop edits on user takeover.',
})
const launch = creativitySession.extend({ sessionId: z.string(), terminalDir: z.string().optional() })

async function binding() {
  const { provider, sessionId, cwd, terminalDir } = launch.parse(JSON.parse(process.env['PRIVA_PLUGIN_SESSION'] ?? '{}'))
  const state = terminalDir ? await readClaudeTerminalState(terminalDir) : undefined
  return creativitySession.parse({ provider, sessionId: state?.sessionId ?? sessionId, cwd: state?.cwd ?? cwd })
}

for (const [name, tool] of Object.entries(creativityTools)) {
  const inputSchema: z.ZodObject = tool.schema
  server.registerTool('creativity_3d_' + name, { description: tool.description, inputSchema }, async (args, request) => {
    try {
      const endpoint = process.env[WHITEBOARD_ENDPOINT_ENV]
      if (!endpoint) throw new Error('3D Creativity requires a running Priva Runner')
      const { url } = z.object({ url: z.url() }).parse(JSON.parse(await readFile(endpoint, 'utf8')))
      const target = new URL('/api/sandbox/creativity-3d/call', url)
      if (target.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(target.hostname)) throw new Error('Expected a local Runner')
      const response = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session: await binding(), name, args, source: 'mcp' }),
        signal: AbortSignal.any([request.mcpReq.signal, AbortSignal.timeout(150_000)]) })
      const result: unknown = await response.json()
      const capture = z.object({ image: z.string() }).safeParse(result)
      if (name === 'capture_view' && capture.success) return { content: [{ type: 'image', mimeType: 'image/png', data: capture.data.image }] }
      return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !response.ok }
    } catch (error) {
      return { content: [{ type: 'text', text: errorMessage(error) }], isError: true }
    }
  })
}
await server.connect(new StdioServerTransport())
