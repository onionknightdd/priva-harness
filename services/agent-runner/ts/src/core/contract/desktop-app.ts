import type { Socket } from 'node:net'
import { z } from 'zod'

export const appDefinition = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u),
  name: z.string().min(1),
  description: z.string().min(1),
  extensions: z.array(z.string()),
  kind: z.enum(['file', 'project']),
})
export type AppDefinition = z.infer<typeof appDefinition>
export interface DesktopCommand {
  engine: string
  session: string
  action: 'open' | 'close' | 'quit' | 'ping' | 'release' | 'export'
}

export const streamMode = z.enum(['preview', 'watch', 'input'])
export type StreamMode = z.infer<typeof streamMode>

export interface DesktopWorker {
  catalog(): Promise<AppDefinition[]>
  desktop(command: DesktopCommand, files?: { input?: string; output?: string }): Promise<void>
  connect(session: string, endpoint: StreamMode): Socket
}
