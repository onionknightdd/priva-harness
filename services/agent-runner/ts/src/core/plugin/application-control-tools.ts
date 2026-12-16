import { z } from 'zod'
import { appDefinition, appInput } from '../contract/desktop-app.js'
import { motionSession } from './motion-tools.js'

export const desktopSession = motionSession
export type DesktopSession = z.infer<typeof desktopSession>
export const scopeOf = ({ provider, sessionId }: Pick<DesktopSession, 'provider' | 'sessionId'>) => provider + ':' + sessionId

const observation = { id: z.uuid(), screenshot: z.boolean().optional().describe('Also capture a JPEG for visual content such as a 3D viewport.') }

export const desktopTools = {
  list: { description: 'List installed apps and file types when a new stream is needed. Reuse an existing window when possible.', schema: z.strictObject({}) },
  open: {
    description: 'Open a listed app for live interaction with a session preview and Workspace takeover. Prefer the current stream, then an active Computer Use desktop for ordinary GUI work. Use streamed Google Chrome when Chrome is named explicitly. Optionally open a private copy of a workspace-relative file.',
    schema: z.strictObject({ app: appDefinition.shape.id, file: z.string().min(1).max(4096).optional(),
      unit: z.enum(['mm', 'm', 'cm', 'in']).optional() }),
  },
  status: { description: 'Check the current conversation’s streamed app and control state (active) and local Computer Use activity (computerActive) when the latest context is missing or unclear.', schema: z.strictObject({}) },
  observe: {
    description: 'Read the active app window or dialog. Returns its accessibility tree (ax), owner and epoch. Read-only, including during user takeover. Use once before acting or after handoff.',
    schema: z.strictObject(observation),
  },
  act: {
    description: 'Batch 1–12 predictable actions in order. Returns updated ax and epoch, so use that result for the next decision. Prefer element indices from the latest ax for click, scroll or type. Coordinates are window screenshot pixels. Stop on takeover. Never replay a failed batch or switch to Computer Use.',
    schema: z.strictObject({ ...observation, expectedEpoch: z.int().positive(), actions: z.array(appInput).min(1).max(12) }),
  },
  close: { description: 'Close this session’s stream if idle. Cannot override human control or discard work.',
    schema: z.strictObject({ id: z.uuid() }) },
}
export type Launch = z.infer<typeof desktopTools.open.schema>
export type AppRequest = z.infer<typeof desktopTools.observe.schema | typeof desktopTools.act.schema>
export type DesktopTool = keyof typeof desktopTools
