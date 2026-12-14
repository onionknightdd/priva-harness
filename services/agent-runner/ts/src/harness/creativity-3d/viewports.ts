import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Result } from './work.js'

const response = z.strictObject({ id: z.uuid(), image: z.string().optional(), error: z.string().max(500).optional() })
const maxImageChars = 6 * 1024 * 1024
interface Client {
  send: (payload: object) => void
  pending: Map<string, (result: z.infer<typeof response>) => void>
}

export class Viewports {
  private readonly clients = new Map<string, Set<Client>>()
  private sequence = 0

  get revision() { return this.sequence }

  attach(path: string, send: Client['send'], snapshot?: object) {
    const client: Client = { send, pending: new Map() }
    const group = this.clients.get(path) ?? new Set<Client>()
    group.add(client)
    this.clients.set(path, group)
    send({ event: 'ready', seq: this.sequence, ...snapshot })
    return {
      receive: (data: string) => {
        const result = response.parse(JSON.parse(data))
        const finish = client.pending.get(result.id)
        if (result.image && result.image.length > maxImageChars) finish?.({ id: result.id, error: 'PNG preview exceeds 4.5 MiB' })
        else finish?.(result)
      },
      close: () => {
        group.delete(client)
        if (!group.size) this.clients.delete(path)
        for (const [id, finish] of client.pending) finish({ id, error: 'Viewport disconnected' })
      },
    }
  }

  publish(path: string, payload: object) {
    const seq = ++this.sequence
    for (const client of this.clients.get(path) ?? []) client.send({ event: 'project', seq, ...payload })
  }

  async request(path: string, event: 'capture_view' | 'set_view', args: { versionId: string; view?: string }): Promise<Result> {
    const client = Array.from(this.clients.get(path) ?? []).at(-1)
    if (!client) throw new Error('OFFLINE: Open this project in a visible 3D workspace first')
    if (client.pending.size >= 3) throw new Error('BUSY: Waiting for browser preview')
    const id = randomUUID()
    return await new Promise<Result>((resolve, reject) => {
      const timeout = setTimeout(() => {
        client.pending.delete(id)
        reject(new Error('The active viewport did not respond'))
      }, 8000)
      client.pending.set(id, result => {
        clearTimeout(timeout)
        client.pending.delete(id)
        if (result.error) reject(new Error(result.error))
        else if (event === 'capture_view' && !result.image?.startsWith('iVBORw0KGgo')) reject(new Error('Expected a PNG preview'))
        else resolve({ versionId: args.versionId, image: result.image, view: args.view })
      })
      client.send({ event, id, ...args })
    })
  }
}
