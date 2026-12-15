import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Socket } from 'node:net'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { CreativityEngine } from '../../../src/core/contract/creativity-3d.js'
import type { DesktopWorker } from '../../../src/core/contract/desktop-app.js'
import type { DesktopSession } from '../../../src/core/plugin/application-control-tools.js'

export const editor: DesktopWorker & CreativityEngine = {
  catalog: () => Promise.resolve([{ id: 'mousepad', name: 'Mousepad', description: 'Text', extensions: ['txt'], kind: 'file' }]),
  connect: () => new Socket(),
  available: () => Promise.resolve(false),
  desktop: () => Promise.resolve(),
  interact: () => Promise.reject(new Error('Unexpected GUI input')),
  run: () => Promise.reject(new Error('Unexpected engine request')),
}

export async function takeEditor(api: FastifyInstance, origin: string, session: DesktopSession) {
  const native = '/api/sandbox/native-applications'
  const opened = await api.inject({ method: 'POST', url: '/api/sandbox/application-control/call',
    payload: { session, name: 'open', args: { app: 'mousepad' } } })
  const { id, epoch } = z.object({ id: z.uuid(), epoch: z.int() }).parse(opened.json())
  const browser = { origin, host: new URL(origin).host }
  const result = await api.inject({ method: 'POST', url: native + '/browser', headers: browser })
  const headers = { ...browser, 'x-priva-tab': randomUUID(), cookie: String(result.headers['set-cookie']).split(';')[0] ?? '' }
  const post = (path: string, payload: object) => api.inject({ method: 'POST', url: native + '/sessions/' + id + path, headers, payload })
  assert.equal((await post('/claim', { provider: session.provider, sessionId: session.sessionId })).statusCode, 200)
  const held = await post('/control', { requestId: randomUUID(), action: 'take', expectedEpoch: epoch })
  assert.equal(held.statusCode, 200)
  return async () => {
    const expectedEpoch = z.object({ epoch: z.int() }).parse(held.json()).epoch
    assert.equal((await post('/control', { requestId: randomUUID(), action: 'release', expectedEpoch })).statusCode, 200)
  }
}
