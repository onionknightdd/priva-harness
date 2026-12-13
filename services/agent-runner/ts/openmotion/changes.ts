import { watch } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import { affectsPreview, compositionsAffectedBy, DELETED_VERSION, identifyFileWrite } from '@hyperframes/studio-server'
import { fileVersion } from './stream-upload.mjs'
import type { AgentActivity } from './shared/agent-activity.ts'

// Watch once per open project. A rename and write often arrive as a burst.
// Hash each settled file once for all listeners, in order, with backpressure.
export function projectChanges(id: string, dir: string, note: (name: string) => Promise<void>) {
  const listeners = new Map<(event: string, data: string) => Promise<void>, () => void>()
  const pending = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  let hashing = false
  let closed = false
  async function notify(name: string) {
    await note(name)
    if (!listeners.size) return
    const file = join(dir, name)
    let version: string | null = null
    try {
      if (!(await stat(file)).isFile()) return
      version = await fileVersion(file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const reload = affectsPreview(dir, name)
    const message = JSON.stringify({
      path: name, version, projectId: id, affectsPreview: reload,
      affectedCompositions: reload ? compositionsAffectedBy(dir, name) : [],
      ...identifyFileWrite(file, version ?? DELETED_VERSION),
    })
    await Promise.all([...listeners.keys()].map(send => send('file-change', message)))
  }
  async function flush() {
    hashing = true
    try {
      for (const name of pending) {
        pending.delete(name)
        if (closed) return
        try { await notify(name) } catch (error) { console.error('Studio change notification failed', error) }
      }
    } finally {
      hashing = false
      timer = undefined
    }
  }
  const watcher = watch(dir, { recursive: true }, (_event, name) => {
    if (!name || name.split(/[\\/]/).some(part => part.startsWith('.') || ['node_modules', 'renders', 'dist', 'output'].includes(part))) return
    pending.add(name)
    if (!hashing && !timer) timer = setTimeout(() => { void flush() }, 45)
  })
  return {
    subscribe: (c: Context) => streamSSE(c, async stream => {
      const send = (event: string, data: string) => stream.writeSSE({ event, data })
      if (closed || stream.aborted) return
      try {
        await new Promise<void>(resolve => {
          listeners.set(send, resolve)
          stream.onAbort(resolve)
        })
      } finally { listeners.delete(send) }
    }),
    activity(event: AgentActivity) {
      if (closed || event.projectId !== id || !listeners.size) return
      const data = JSON.stringify(event)
      for (const send of listeners.keys()) {
        void send('agent-activity', data).catch(error => console.error('Studio cursor notification failed', error))
      }
    },
    close() {
      closed = true
      clearTimeout(timer)
      pending.clear()
      for (const finish of listeners.values()) finish()
      listeners.clear()
      watcher.close()
    },
  }
}
