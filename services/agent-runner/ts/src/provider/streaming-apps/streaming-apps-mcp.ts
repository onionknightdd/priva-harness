import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { desktopSession, desktopTools } from '../../core/plugin/streaming-apps-tools.js'
import { errorMessage } from '../../core/util/errors.js'
import { readClaudeTerminalState } from '../claude/terminal/claude-terminal-hooks.js'
import { callStreamingApps, StreamingContext } from './streaming-apps-client.js'

const server = new McpServer({ name: 'streaming-apps', version: '1.0.0' }, {
  instructions: 'Check status first. Reuse a streamed app for follow-up GUI work with observe and act. User takeover revokes input. Never open a duplicate on the desktop.',
})
const launch = desktopSession.extend({ sessionId: z.string(), terminalDir: z.string().optional() })

async function binding() {
  const { provider, sessionId, cwd, terminalDir } = launch.parse(JSON.parse(process.env['PRIVA_PLUGIN_SESSION'] ?? '{}'))
  const state = terminalDir ? await readClaudeTerminalState(terminalDir) : undefined
  return desktopSession.parse({ provider, sessionId: state?.sessionId ?? sessionId, cwd: state?.cwd ?? cwd })
}

const context = new StreamingContext()
server.registerTool('streaming_apps_context', {
  inputSchema: z.strictObject({ event: z.enum(['UserPromptSubmit', 'PostToolBatch']) }),
}, async ({ event }) => {
  const additionalContext = await context.read(await binding(), event === 'UserPromptSubmit')
  const output = additionalContext ? { hookSpecificOutput: { hookEventName: event, additionalContext } } : {}
  return { content: [{ type: 'text', text: JSON.stringify(output) }] }
})

for (const [name, tool] of Object.entries(desktopTools)) {
  const inputSchema: z.ZodObject = tool.schema
  server.registerTool('streaming_apps_' + name, { description: tool.description, inputSchema }, async (args, request) => {
    try {
      const response = await callStreamingApps(await binding(), name, args,
        AbortSignal.any([request.mcpReq.signal, AbortSignal.timeout(450_000)]))
      const result: unknown = await response.json()
      if (name === 'observe' && response.ok) {
        const { image, ...metadata } = z.looseObject({ image: z.string() }).parse(result)
        return { content: [{ type: 'text', text: JSON.stringify(metadata) }, { type: 'image', mimeType: 'image/jpeg', data: image }] }
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !response.ok }
    } catch (error) {
      return { content: [{ type: 'text', text: errorMessage(error) }], isError: true }
    }
  })
}
await server.connect(new StdioServerTransport())
