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
const element = z.int().nonnegative().describe('Element index in the latest accessibility tree')
const click = { type: z.literal('click'), button, modifiers, count: z.int().min(1).max(3).optional() }
const scroll = { type: z.literal('scroll'), direction: z.enum(['up', 'down', 'left', 'right']), steps: z.int().min(1).max(20) }
export const appInput = z.union([
  z.strictObject({ ...click, element }),
  z.strictObject({ ...scroll, element }),
  z.strictObject({ type: z.literal('move'), ...point }),
  z.strictObject({ ...click, ...point }),
  z.strictObject({ type: z.literal('drag'), ...point, to: z.strictObject(point), button, modifiers }),
  z.strictObject({ ...scroll, ...point }),
  z.strictObject({ type: z.literal('key'), key: z.string().regex(/^(?:[a-zA-Z0-9]|F(?:[1-9]|1[0-2])|Return|Tab|BackSpace|Escape|Delete|Insert|space|Home|End|Page_Up|Page_Down|Left|Right|Up|Down|plus|minus|equal|comma|period|slash|bracketleft|bracketright)$/u), modifiers }),
  z.strictObject({ type: z.literal('type'), text: z.string().min(1).max(512).regex(/^[^\0]+$/u), element: element.optional() }),
])
export type AppInput = z.infer<typeof appInput>
export const appFrame = z.strictObject({
  width: z.int().positive(), height: z.int().positive(), dialog: z.boolean(),
  ax: z.string().min(1).max(64_000),
  image: z.base64().min(4).max(3_000_000).optional(),
})

export type Interaction = { engine: string; session: string; screenshot: boolean } & (
  { action: 'observe' } | { action: 'act'; actions: AppInput[] }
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
  interact(command: Interaction, signal: AbortSignal): Promise<z.infer<typeof appFrame>>
  desktop(command: DesktopCommand, files?: { input?: string; output?: string }): Promise<void>
  connect(session: string, endpoint: StreamMode): Socket
}
