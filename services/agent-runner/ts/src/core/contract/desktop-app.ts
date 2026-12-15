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

const point = { x: z.int().min(0).max(1279), y: z.int().min(0).max(799) }
const button = z.enum(['left', 'middle', 'right']).optional()
const modifiers = z.array(z.enum(['ctrl', 'shift', 'alt', 'super'])).max(4).optional()
export const appInput = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('move'), ...point }),
  z.strictObject({ type: z.literal('click'), ...point, button, modifiers, count: z.int().min(1).max(3).optional() }),
  z.strictObject({ type: z.literal('drag'), ...point, to: z.strictObject(point), button, modifiers }),
  z.strictObject({ type: z.literal('scroll'), ...point, direction: z.enum(['up', 'down', 'left', 'right']), steps: z.int().min(1).max(20) }),
  z.strictObject({ type: z.literal('key'), key: z.string().regex(/^(?:[a-zA-Z0-9]|F(?:[1-9]|1[0-2])|Return|Tab|BackSpace|Escape|Delete|Insert|space|Home|End|Page_Up|Page_Down|Left|Right|Up|Down|plus|minus|equal|comma|period|slash|bracketleft|bracketright)$/u), modifiers }),
  z.strictObject({ type: z.literal('type'), text: z.string().min(1).max(512).regex(/^[^\0]+$/u) }),
])
export type AppInput = z.infer<typeof appInput>
export const appFrame = z.strictObject({
  width: z.literal(1280), height: z.literal(800), dialog: z.boolean(),
  image: z.base64().min(4).max(3_000_000),
})

export type Interaction = { engine: string; session: string } & (
  { action: 'observe' } | { action: 'act'; inputEvent: AppInput }
)
export interface DesktopCommand {
  engine: string
  session: string
  action: 'open' | 'close' | 'quit' | 'ping' | 'release' | 'export'
}

export const streamMode = z.enum(['preview', 'watch', 'input'])
export type StreamMode = z.infer<typeof streamMode>

export interface DesktopWorker {
  catalog(): Promise<AppDefinition[]>
  interact(command: Interaction, signal: AbortSignal): Promise<z.infer<typeof appFrame> | undefined>
  desktop(command: DesktopCommand, files?: { input?: string; output?: string }): Promise<void>
  connect(session: string, endpoint: StreamMode): Socket
}
