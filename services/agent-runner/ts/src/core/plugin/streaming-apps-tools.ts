import { z } from 'zod'
import { appDefinition } from '../contract/desktop-app.js'
import { motionSession } from './motion-tools.js'

export const desktopSession = motionSession
export type DesktopSession = z.infer<typeof desktopSession>
export const scopeOf = ({ provider, sessionId }: Pick<DesktopSession, 'provider' | 'sessionId'>) => provider + ':' + sessionId

export const desktopTools = {
  list: { description: 'List installed streaming apps, their uses and supported file extensions.', schema: z.strictObject({}) },
  open: {
    description: 'Show one listed app in the session preview. Optionally open a private copy of a workspace-relative file. The user chooses when to take control in Workspace.',
    schema: z.strictObject({ app: appDefinition.shape.id, file: z.string().min(1).max(4096).optional(),
      unit: z.enum(['mm', 'm', 'cm', 'in']).optional() }),
  },
  status: { description: 'Inspect this session’s active stream and control state.', schema: z.strictObject({}) },
  close: { description: 'Close this session’s stream if idle. Cannot override human control or discard work.',
    schema: z.strictObject({ id: z.uuid() }) },
}
export type Launch = z.infer<typeof desktopTools.open.schema>
export type DesktopTool = keyof typeof desktopTools
