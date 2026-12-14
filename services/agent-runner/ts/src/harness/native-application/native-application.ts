import { randomBytes, randomUUID } from 'node:crypto'
import type { CreativityEngine, Engine } from '../../core/contract/creativity-3d.js'
import { errorMessage } from '../../core/util/errors.js'
import { editable } from '../creativity-3d/engines.js'
import { type DesignProject, type ProjectStore, type Source } from '../creativity-3d/project.js'

export interface BrowserIdentity { principal: string; tab: string }
interface Ticket { principal: string; token: string; epoch: number; expires: number; input: boolean }
export interface Application {
  id: string
  app: Engine
  store: ProjectStore
  sourceId: string
  versionId: string
  draftId: string | undefined
  browser: BrowserIdentity | undefined
  epoch: number
  dirty: boolean
  leaseUntil: number
  lastSeen: number
  error: string | undefined
  stop: (() => void) | undefined
  ticket: Ticket | undefined
}

export function state(app: Application) {
  return { id: app.id, app: app.app, projectId: app.store.id, sourceId: app.sourceId, versionId: app.versionId, draftId: app.draftId,
    owner: app.leaseUntil > Date.now() ? 'human' : 'agent', epoch: app.epoch, dirty: app.dirty, error: app.error, leaseUntil: app.leaseUntil }
}

const busy = 'BUSY: Finish or close the other native application first'
const denied = 'NOT_FOUND: Application session unavailable'
const stale = 'VERSION_CONFLICT: Control changed. Reconnect in observation mode.'
const leaseMs = 30_000

export class NativeApplicationService {
  private app: Application | undefined
  private readonly timer: NodeJS.Timeout
  private tail = Promise.resolve()
  private checking = false
  private readonly transitions = new Set<Promise<void>>()
  private starting?: string | undefined
  private expiry: NodeJS.Timeout | undefined
  private readonly receipts = new Map<string, { body: string; result: object }>()

  constructor(private readonly worker: CreativityEngine | undefined,
    private readonly checkpoint: (app: Application, publish: boolean) => Promise<void>) {
    this.timer = setInterval(() => {
      if (!this.app || this.checking) return
      this.checking = true
      void this.exclusive(async () => await this.monitor()).catch((error: unknown) => {
        if (this.app) this.app.error = errorMessage(error)
      }).finally(() => { this.checking = false })
    }, 5000)
    this.timer.unref()
  }

  // A native input grant must not race a main-thread command, including its
  // validation and publication. Stream teardown itself is always synchronous.
  async exclusive<T>(fn: () => Promise<T> | T) {
    const next = this.tail.then(fn)
    this.tail = next.then(() => undefined, () => undefined)
    return await next
  }

  // Status and ticket issuance check identity, epoch and lease synchronously.
  // Only wait for a handoff/close to settle, never for an unrelated render.
  async observe<T>(read: () => T) {
    while (this.transitions.size) await Promise.allSettled(this.transitions)
    return read()
  }

  private async transition(change: () => Promise<void>) {
    const pending = change()
    this.transitions.add(pending)
    try { await pending }
    finally { this.transitions.delete(pending) }
  }

  async once(identity: BrowserIdentity, requestId: string, body: string, operation: () => Promise<object>) {
    return await this.exclusive(async () => {
      const key = identity.principal + identity.tab + requestId
      const saved = this.receipts.get(key)
      if (saved) {
        if (saved.body !== body) throw new Error('VERSION_CONFLICT: Request ID already used')
        return saved.result
      }
      const result = await operation()
      this.receipts.set(key, { body, result })
      if (this.receipts.size > 100) this.receipts.delete(this.receipts.keys().next().value ?? '')
      return result
    })
  }

  checkIdle(workspace: string) {
    if (this.starting === workspace || this.app?.store.workspace === workspace) throw new Error(busy)
  }

  current(store: ProjectStore) {
    return this.app?.store.directory === store.directory ? this.app : undefined
  }

  requireFreeWorker() {
    if (this.app?.leaseUntil || this.app?.dirty || this.app?.error) {
      throw new Error('CONTROL_HELD: Return controls and save a checkpoint before editing')
    }
  }

  async writable(store: ProjectStore, reuse?: string | null) {
    this.requireFreeWorker()
    const app = this.app
    if (!app) return
    if (app.store.directory === store.directory && (reuse === undefined || reuse === app.sourceId)) return app
    if (app.stop || app.ticket && app.ticket.expires > Date.now()) throw new Error(busy)
    // Only a detached, fully checkpointed process may be evicted.
    await this.stop(app)
  }

  async open(store: ProjectStore, project: DesignProject, source: Source, browser?: BrowserIdentity) {
    const engine = editable(source)
    this.starting = store.workspace
    try {
      return await this.start(store, project, source, engine, browser)
    } finally { this.starting = undefined }
  }

  private async start(store: ProjectStore, project: DesignProject, source: Source, engine: Engine, browser?: BrowserIdentity) {
    if (!this.worker || !await this.worker.available()) throw new Error('OFFLINE: The native application worker is offline')
    if (this.app && (this.app.store.directory !== store.directory || this.app.sourceId !== source.id)) await this.writable(store, source.id)
    if (this.app) {
      const app = this.app
      if (app.store.directory !== store.directory || app.sourceId !== source.id) throw new Error(busy)
      if (app.versionId !== project.head.id || app.draftId !== project.draft?.id) throw new Error(stale)
      if (browser) {
        if (app.browser && (app.browser.principal !== browser.principal || app.browser.tab !== browser.tab)
          && (app.stop || app.leaseUntil || app.ticket && app.ticket.expires > Date.now())) throw new Error(busy)
        if (app.browser && (app.browser.principal !== browser.principal || app.browser.tab !== browser.tab)) this.revoke(app)
        app.browser = browser
      }
      app.lastSeen = Date.now()
      return app
    }
    const id = randomUUID()
    const input = await store.path(source.source)
    await this.worker.run({ engine, session: id, action: 'open' }, { input })
    this.app = { id, app: engine, store, versionId: project.head.id, draftId: project.draft?.id,
      sourceId: source.id, browser, epoch: 1, leaseUntil: 0, dirty: false, lastSeen: Date.now(),
      error: undefined, ticket: undefined, stop: undefined }
    return this.app
  }

  private access(id: string, browser: BrowserIdentity, epoch?: number) {
    const app = this.app
    if (id !== app?.id || app.browser?.principal !== browser.principal || app.browser.tab !== browser.tab) throw new Error(denied)
    if (epoch !== undefined && epoch !== app.epoch) throw new Error(stale)
    return app
  }

  status(id: string, browser: BrowserIdentity) {
    return state(this.access(id, browser))
  }

  ticket(id: string, browser: BrowserIdentity, epoch: number) {
    const app = this.access(id, browser, epoch)
    if (app.leaseUntil && app.leaseUntil <= Date.now()) throw new Error(stale)
    const token = 'priva.' + randomBytes(32).toString('hex')
    app.lastSeen = Date.now()
    app.ticket = { principal: browser.principal, token, epoch, input: !!app.leaseUntil, expires: Date.now() + 15_000 }
    return { token, ...state(app) }
  }

  consume(id: string, principal: string, token: string) {
    const app = this.app
    const ticket = app?.ticket
    if (app?.id !== id || ticket?.principal !== principal || ticket.token !== token
      || ticket.expires <= Date.now() || ticket.epoch !== app.epoch || ticket.input && app.leaseUntil <= Date.now()) throw new Error(denied)
    app.ticket = undefined
    return (relay: (upstream: ReturnType<CreativityEngine['connect']>, closed: () => void) => () => void) => {
      if (!this.worker || app !== this.app || ticket.epoch !== app.epoch || ticket.input && app.leaseUntil <= Date.now()) return false
      const previous = app.stop
      app.stop = undefined
      previous?.()
      const socket = this.worker.connect(app.id, ticket.input ? 'input' : 'watch')
      const stop = relay(socket, () => {
        if (this.app !== app || app.stop !== stop) return
        app.stop = undefined
        app.lastSeen = Date.now()
        if (ticket.input) this.detach(app)
      })
      app.stop = stop
      app.lastSeen = Date.now()
      return true
    }
  }

  private renew(app: Application) {
    clearTimeout(this.expiry)
    app.leaseUntil = Date.now() + leaseMs
    this.expiry = setTimeout(() => {
      if (app === this.app && app.leaseUntil) this.detach(app)
    }, leaseMs)
    this.expiry.unref()
  }

  private revoke(app: Application) {
    clearTimeout(this.expiry)
    const stop = app.stop
    app.stop = undefined
    app.ticket = undefined
    app.epoch++
    app.leaseUntil = 0
    stop?.()
  }

  private async handoff(app: Application, publish: boolean) {
    this.revoke(app)
    try {
      await this.worker?.run({ session: app.id, engine: app.app, action: 'release' }, {})
      if (app.dirty || publish) await this.checkpoint(app, publish)
      app.dirty = false
      app.error = undefined
    } catch (error) {
      app.error = errorMessage(error)
      throw error
    }
  }

  private detach(app: Application) {
    this.revoke(app)
    const epoch = app.epoch
    void this.transition(() => this.exclusive(async () => {
      if (app === this.app && app.epoch === epoch && app.dirty) await this.handoff(app, false)
    })).catch((error: unknown) => { app.error = errorMessage(error) })
  }

  async control(id: string, browser: BrowserIdentity, epoch: number, action: 'take' | 'renew' | 'release' | 'save' | 'checkpoint' | 'close' | 'discard') {
    const app = this.access(id, browser, epoch)
    app.lastSeen = Date.now()
    switch (action) {
      case 'take':
        if (app.leaseUntil) throw new Error(stale)
        this.revoke(app)
        this.renew(app)
        app.dirty = true
        break
      case 'renew':
        if (app.leaseUntil <= Date.now()) throw new Error(stale)
        this.renew(app)
        break
      case 'release': case 'save': case 'checkpoint':
        await this.transition(() => this.handoff(app, action === 'save'))
        break
      case 'close': case 'discard':
        await this.stop(app, action === 'close')
        return { closed: true }
    }
    return state(app)
  }

  async stop(app: Application, checkpoint = false) {
    if (this.app !== app) return
    await this.transition(async () => {
      if (checkpoint && app.dirty) await this.handoff(app, false)
      this.revoke(app)
      await this.worker?.run({ session: app.id, engine: app.app, action: 'close' }, {})
      this.app = undefined
    })
  }

  private async monitor() {
    const app = this.app
    if (!app) return
    try { await this.worker?.run({ session: app.id, engine: app.app, action: 'ping' }, {}) }
    catch (error) {
      this.revoke(app)
      this.app = undefined
      throw error
    }
    if (app.leaseUntil && app.leaseUntil <= Date.now()) await this.transition(() => this.handoff(app, false))
    if (app.stop) app.lastSeen = Date.now()
    if (Date.now() - app.lastSeen >= 300_000) await this.stop(app, true)
  }

  async close() {
    clearInterval(this.timer)
    await this.exclusive(async () => {
      const app = this.app
      if (!app) return
      try { if (app.dirty) await this.transition(() => this.handoff(app, false)) }
      finally { await this.stop(app) }
    })
  }
}
