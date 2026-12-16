import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import type { DesktopSession } from '../../core/plugin/application-control-tools.js'
import { WHITEBOARD_ENDPOINT_ENV } from '../../core/tool/whiteboard.js'
import { errorMessage } from '../../core/util/errors.js'

export async function callApplicationControl(session: DesktopSession, name: string, args: unknown, signal: AbortSignal) {
  const endpoint = process.env[WHITEBOARD_ENDPOINT_ENV]
  if (!endpoint) throw new Error('Application Control requires a running Priva Runner')
  const { url } = z.object({ url: z.url() }).parse(JSON.parse(await readFile(endpoint, 'utf8')))
  const target = new URL('/api/sandbox/application-control/call', url)
  if (target.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(target.hostname)) throw new Error('Expected a local Runner')
  return await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session, name, args }), signal })
}

const snapshot = z.object({
  computerActive: z.boolean(),
  active: z.object({
    id: z.uuid(), app: z.string(), owner: z.enum(['human', 'agent']), epoch: z.int(), takeoverEpoch: z.int().optional(),
  }).nullable(),
})

const desktopOnly = 'Local Computer Use is active. No streamed app is open. Reuse the desktop via cua_repl if available for ordinary GUI work. '
  + 'A generic browser request can use desktop Chromium. An explicit request to open Chrome uses streamed Google Chrome. '
  + 'Honor requests for separate streams and dedicated plugin windows.'

// Exclude document text, paths and window titles from host instructions.
export class ApplicationControlContext {
  private previous: string | undefined

  async read(session: DesktopSession, repeat: boolean) {
    if (!process.env[WHITEBOARD_ENDPOINT_ENV]) return
    try {
      const response = await callApplicationControl(session, 'status', {}, AbortSignal.timeout(1000))
      if (!response.ok) throw new Error('Status returned HTTP ' + String(response.status))
      const { active, computerActive } = snapshot.parse(await response.json())
      const key = active ? [active.id, active.epoch, active.owner, computerActive].join(':') : computerActive ? 'computer' : undefined
      const changed = key !== this.previous
      if (!repeat && !changed) return
      this.previous = key
      if (!active) {
        if (computerActive) return desktopOnly
        return changed ? 'No active app stream or local Computer Use in this conversation.' : undefined
      }
      const target = 'Application Control (' + active.app + ', id ' + active.id + '). '
      if (active.owner === 'human') {
        return target + 'The user has taken control. Stop all app input and edits. You may observe only. Do not retry, open another copy or switch to Computer Use. Wait for handoff.'
          + (computerActive ? ' Local Computer Use is also active.' : '')
      }
      const handoff = active.takeoverEpoch ? 'The user has returned control. Discard pending gestures. ' : ''
      const desktop = computerActive
        ? 'Local Computer Use is also active. Reuse cua_repl only for separate desktop work.'
        : 'Local Computer Use is inactive. Only start it for separate desktop tasks.'
      return target + handoff + 'Stay in this exact stream for any task it can handle, including dialogs and browser navigation. '
        + 'Use application_control_observe before first input or after handoff. Batch steps in application_control_act and reuse its updated ax. '
        + desktop
    } catch (error) {
      // A missing Runner must not stop unrelated turns. The input gate still
      // checks the actual lease and epoch independently on every action.
      process.emitWarning('Application Control context unavailable. ' + errorMessage(error))
    }
  }
}
