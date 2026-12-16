import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { desktopSession, desktopTools } from '../../core/plugin/application-control-tools.js'
import { errorMessage } from '../../core/util/errors.js'
import { readClaudeTerminalState } from '../claude/terminal/claude-terminal-hooks.js'
import { callApplicationControl, ApplicationControlContext } from './application-control-client.js'

const server = new McpServer({ name: 'application-control', version: '1.0.0' }, {
  instructions: 'Use the latest session context or check status if uncertain. Stay in a stream that can handle the task. '
    + 'Otherwise reuse active local Computer Use for ordinary GUI work, including generic browsing. '
    + 'Explicit Chrome requests use streamed Google Chrome. Respect separate stream requests and dedicated plugin windows. '
    + 'Observe once, batch predictable actions in act and verify its updated accessibility tree. Use screenshots only for visual tasks. '
    + 'User takeover revokes input. Never open a duplicate on the desktop.',
})
const launch = desktopSession.extend({ sessionId: z.string(), terminalDir: z.string().optional() })

async function binding() {
  const { provider, sessionId, cwd, terminalDir } = launch.parse(JSON.parse(process.env['PRIVA_PLUGIN_SESSION'] ?? '{}'))
  const state = terminalDir ? await readClaudeTerminalState(terminalDir) : undefined
  return desktopSession.parse({ provider, sessionId: state?.sessionId ?? sessionId, cwd: state?.cwd ?? cwd })
}

const context = new ApplicationControlContext()
server.registerTool('application_control_context', {
  inputSchema: z.strictObject({ event: z.enum(['UserPromptSubmit', 'PostToolBatch']) }),
}, async ({ event }) => {
  const additionalContext = await context.read(await binding(), event === 'UserPromptSubmit')
  const output = additionalContext ? { hookSpecificOutput: { hookEventName: event, additionalContext } } : {}
  return { content: [{ type: 'text', text: JSON.stringify(output) }] }
})

for (const [name, tool] of Object.entries(desktopTools)) {
  const inputSchema: z.ZodObject = tool.schema
  server.registerTool('application_control_' + name, { description: tool.description, inputSchema }, async (args, request) => {
    try {
      const response = await callApplicationControl(await binding(), name, args,
        AbortSignal.any([request.mcpReq.signal, AbortSignal.timeout(450_000)]))
      const result: unknown = await response.json()
      if ((name === 'observe' || name === 'act') && response.ok) {
        const { image, ax, ...metadata } = z.looseObject({ ax: z.string(), image: z.string().optional() }).parse(result)
        const content = [{ type: 'text' as const, text: JSON.stringify(metadata) }, { type: 'text' as const, text: ax }]
        return { content: image ? [...content, { type: 'image', mimeType: 'image/jpeg', data: image }] : content }
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !response.ok }
    } catch (error) {
      return { content: [{ type: 'text', text: errorMessage(error) }], isError: true }
    }
  })
}
await server.connect(new StdioServerTransport())
