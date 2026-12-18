import type { Readable } from 'node:stream'
import { z } from 'zod'

export const draftHeader = z.strictObject({
  space: z.uuid(),
  scope: z.string().min(1).max(512),
  kind: z.enum(['annotations', 'office', 'office-view', 'view', 'composer', 'outbox', 'answer', 'memory', 'profile', 'mcp', 'motion', 'design', 'board', 'model', 'form']),
  path: z.string().max(4096),
  count: z.int().min(0).max(100_000),
  mode: z.enum(['office', 'source', 'render', 'edit']).optional(),
  base: z.string().max(256).optional(),
  revision: z.uuid(),
})
export type DraftHeader = z.infer<typeof draftHeader>
export interface DraftIndex {
  space: string
  entries: (DraftHeader & { updated: number; bytes?: number | undefined })[]
}

export interface DraftStore {
  list(): Promise<DraftIndex>
  read(revision: string): Promise<Readable | undefined>
  write(header: DraftHeader, previous: string | null, bytes: Buffer | AsyncIterable<Uint8Array>): Promise<boolean>
  remove(revision: string): Promise<void>
}
