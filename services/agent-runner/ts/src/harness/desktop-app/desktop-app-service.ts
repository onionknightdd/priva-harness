import { randomBytes, randomUUID } from 'node:crypto'
import { streamIdleMs } from './computer-activity.js'
import type { DesktopWorker, StreamMode } from '../../core/contract/desktop-app.js'
import type { AppRequest } from '../../core/plugin/application-control-tools.js'
import { errorMessage } from '../../core/util/errors.js'

export interface BrowserIdentity { principal: string; tab: string }
interface Ticket { principal: string; token: string; epoch: number; expires: number; mode: StreamMode; consumed?: boolean }

export interface AppBinding {
  key: string
  workspace: string
  input?: string | undefined
  metadata(): object
  checkpoint?(id: string, publish: boolean): Promise<void>
  unchanged?(id: string): Promise<boolean>
  beforeClose?(id: string): Promise<void>
}

export interface Application<B extends AppBinding = AppBinding> {
  id: string
  app: string
  name: string
  scope: string | undefined
  binding: B
  browser: BrowserIdentity | undefined
  epoch: number
  observedEpoch?: number
  takeoverEpoch?: number
  dirty: boolean
  leaseUntil: number
  lastSeen: number
  error: string | undefined
  stop: (() => void) | undefined
  ticket: Ticket | undefined
}

export function state(app: Application) {
  return { id: app.id, app: app.app, name: app.name, ...app.binding.metadata(),
    owner: app.leaseUntil > Date.now() ? 'human' : 'agent', epoch: app.epoch, dirty: app.dirty, error: app.error, leaseUntil: app.leaseUntil }
}

export const busy = 'BUSY: Finish or close the other native application first'
const denied = 'NOT_FOUND: Application session unavailable'
const stale = 'VERSION_CONFLICT: Control changed. Reconnect in observation mode.'
const taken = 'CONTROL_HELD: The user has taken control of this streamed app. Stop input, including pending actions. Do not switch to Computer Use. Wait for handoff and call application_control_observe again.'
const processing = 'BUSY: Application is processing a task. Try again when it finishes.'
const leaseMs = 30_000

export class DesktopAppService {
  private app: Application | undefined
  private readonly timer: NodeJS.Timeout
  private tail = Promise.resolve()
  private pending = 0
  private checking = false
  private interaction: AbortController | undefined
  private readonly transitions = new Set<Promise<void>>()
  private starting: { scope: string | undefined; workspace: string } | undefined
  private readonly retiring = new Set<string>()
  private expiry: NodeJS.Timeout | undefined
  private readonly receipts = new Map<string, { body: string; result: object }>()

  private readonly listeners = new Set<() => void>()

  constructor(private readonly worker?: DesktopWorker) {
    this.timer = setInterval(() => {
      if (!this.app || this.checking || this.interaction) return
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
    ++this.pending
    const next = this.tail.then(fn)
    this.tail = next.then(() => undefined, () => undefined)
    try { return await next } finally { --this.pending }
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

  async once(identity: BrowserIdentity, requestId: string, body: string, operation: () => Promise<object>, take?: { id: string; epoch: number }) {
    const key = identity.principal + identity.tab + requestId
    // Never grant a stale takeover after a render or a long publication.
    if (take && !this.receipts.has(key)) {
      // Only a valid takeover can interrupt input. The exclusive queue waits for
      // the worker to release pressed keys and buttons before issuing a lease.
      const app = this.access(take.id, identity, take.epoch)
      if (app.leaseUntil) throw new Error(stale)
      if (this.pending > Number(this.checking) + Number(!!this.interaction)) throw new Error(processing)
      this.interaction?.abort(new Error(taken))
    }
    return await this.exclusive(async () => {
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
    if (this.starting?.workspace === workspace || this.starting?.scope === workspace ||
        this.app?.scope === workspace || this.app?.binding.workspace === workspace) throw new Error(busy)
  }

  retire(scope: string) {
    this.checkIdle(scope)
    this.retiring.add(scope)
  }

  release(scope: string) { this.retiring.delete(scope) }

  get active() { return this.app }

  subscribe(update: () => void) {
    update()
    this.listeners.add(update)
    return () => this.listeners.delete(update)
  }

  private changed() {
    for (const update of this.listeners) update()
  }

  requireFreeWorker() {
    if (this.app?.leaseUntil) throw new Error(taken)
    if (this.app?.dirty || this.app?.error) {
      throw new Error('CONTROL_HELD: Return controls and save a checkpoint before editing')
    }
  }

  // An internal process without a conversation may be reused until another
  // app needs the slot. Never displace a published stream or unsaved edits.
  async evictDetached() {
    const app = this.app
    if (!app) return
    this.requireFreeWorker()
    if (app.scope || app.stop || app.ticket && app.ticket.expires > Date.now()) throw new Error(busy)
    await this.stop(app)
  }

  async catalog() {
    return await this.worker?.catalog() ?? []
  }

  claim(id: string, scope: string, browser: BrowserIdentity) {
    const app = this.app
    if (app?.id !== id || app.scope !== scope) throw new Error(denied)
    if (app.browser && (app.browser.principal !== browser.principal || app.browser.tab !== browser.tab)) {
      if (app.stop || app.leaseUntil || app.ticket && app.ticket.expires > Date.now()) throw new Error(busy)
      this.revoke(app)
    }
    app.browser = browser
    return state(app)
  }

  // Call under exclusive(), together with validation of the source revision.
  async open<B extends AppBinding>(appId: string, binding: B, scope?: string, browser?: BrowserIdentity): Promise<Application<B>> {
    if (scope && this.retiring.has(scope)) throw new Error(busy)
    if (this.app && (this.app.app !== appId || this.app.binding.key !== binding.key)) await this.evictDetached()
    const existing = this.app
    if (existing) {
      if (existing.scope && scope && existing.scope !== scope) throw new Error(busy)
      if (scope) existing.scope = scope
      if (scope && browser) this.claim(existing.id, scope, browser)
      existing.lastSeen = Date.now()
      this.changed()
      return existing as Application<B>
    }
    this.starting = { scope, workspace: binding.workspace }
    try {
      const definition = (await this.catalog()).find(item => item.id === appId)
      if (!this.worker || !definition) throw new Error('OFFLINE: Requested desktop application is unavailable')
      const id = randomUUID()
      await this.worker.desktop({ engine: appId, session: id, action: 'open' }, binding.input ? { input: binding.input } : {})
      const app: Application<B> = { id, app: appId, name: definition.name, binding, scope, browser, epoch: 1,
        leaseUntil: 0, dirty: false, lastSeen: Date.now(), error: undefined, ticket: undefined, stop: undefined }
      this.app = app
      this.changed()
      return app
    } finally { this.starting = undefined }
  }

  private scoped(id: string, scope: string) {
    if (this.app?.id !== id || this.app.scope !== scope) throw new Error(denied)
    return this.app
  }

  async interact(scope: string, input: AppRequest) {
    const { id, screenshot = false } = input
    const app = this.scoped(id, scope)
    if ('actions' in input && app.leaseUntil) throw new Error(taken)
    // Never buffer gestures behind other gestures, a render or an ownership change.
    if (this.interaction || this.pending > Number(this.checking)) throw new Error(processing)
    const controller = new AbortController()
    this.interaction = controller
    return await this.exclusive(async () => {
      const { signal } = controller
      try {
        signal.throwIfAborted()
        this.scoped(id, scope)
        if (!this.worker) throw new Error('OFFLINE: Application worker unavailable')
        const target = { engine: app.app, session: id, screenshot }
        const epoch = app.epoch
        if ('actions' in input) {
          if (app.leaseUntil) throw new Error(taken)
          if (input.expectedEpoch !== epoch || app.observedEpoch !== epoch) {
            throw new Error('VERSION_CONFLICT: Call application_control_observe again before acting. Do not replay old input.')
          }
          if (app.error) throw new Error('CONTROL_HELD: Resolve the failed checkpoint in Workspace before editing.')
          // Even an interrupted gesture can have changed the working copy.
          if (input.actions.some(action => action.type !== 'move')) app.dirty = true
        }
        // A partial batch may leave the window in a new state. Only a successful
        // observation (including the one returned by act) authorizes more input.
        delete app.observedEpoch
        const frame = await this.worker.interact('actions' in input
          ? { ...target, action: 'act', actions: input.actions }
          : { ...target, action: 'observe' }, signal)
        signal.throwIfAborted()
        if (epoch !== app.epoch) throw new Error('VERSION_CONFLICT: Observe the current application again')
        if (!app.leaseUntil) app.observedEpoch = epoch
        return { ...state(app), ...frame }
      } catch (error) {
        signal.throwIfAborted()
        throw error
      } finally { this.interaction = undefined }
    })
  }

  async closeForAgent(id: string, scope: string) {
    const app = this.scoped(id, scope)
    const epoch = app.epoch
    if (app.leaseUntil) throw new Error(taken)
    if (this.interaction) throw new Error(processing)
    return await this.exclusive(async () => {
      this.scoped(id, scope)
      if (app.leaseUntil) throw new Error(taken)
      if (app.epoch !== epoch) throw new Error(stale)
      if (app.error) throw new Error('CONTROL_HELD: Resolve the failed checkpoint before closing.')
      await this.stop(app, true)
      return { closed: true }
    })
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

  ticket(id: string, browser: BrowserIdentity, epoch: number, mode: StreamMode) {
    const app = this.access(id, browser, epoch)
    if ((mode === 'input') !== !!app.leaseUntil || app.leaseUntil && app.leaseUntil <= Date.now()) throw new Error(stale)
    const token = 'priva.' + randomBytes(32).toString('hex')
    app.ticket = { principal: browser.principal, token, epoch, mode, expires: Date.now() + 15_000 }
    return { token, ...state(app) }
  }

  consume(id: string, principal: string, token: string) {
    const app = this.app
    const ticket = app?.ticket
    if (app?.id !== id || ticket?.principal !== principal || ticket.token !== token || ticket.consumed
      || ticket.expires <= Date.now() || ticket.epoch !== app.epoch || ticket.mode === 'input' && app.leaseUntil <= Date.now()) throw new Error(denied)
    ticket.consumed = true
    return (relay: (upstream: ReturnType<DesktopWorker['connect']>, closed: () => void) => () => void) => {
      if (!this.worker || app !== this.app || app.ticket !== ticket || ticket.expires <= Date.now() ||
          ticket.epoch !== app.epoch || ticket.mode === 'input' && app.leaseUntil <= Date.now()) return false
      app.ticket = undefined
      const previous = app.stop
      app.stop = undefined
      previous?.()
      const socket = this.worker.connect(app.id, ticket.mode)
      const stop = relay(socket, () => {
        if (this.app !== app || app.stop !== stop) return
        app.stop = undefined
        app.lastSeen = Date.now()
        if (ticket.mode === 'input') this.detach(app)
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

  private async handoff(app: Application, publish: boolean, normalRelease = false) {
    const check = normalRelease && app.leaseUntil > Date.now() && !app.dirty && !app.error
    if (app.leaseUntil) app.dirty = true
    this.revoke(app)
    try {
      await this.worker?.desktop({ session: app.id, engine: app.app, action: 'release' }, {})
      let clean = false
      if (check && app.binding.unchanged) {
        try { clean = await app.binding.unchanged(app.id) }
        catch (error) {
          process.emitWarning('Unable to confirm document changes. Taking a full checkpoint. ' + errorMessage(error))
        }
      }
      if (!clean && (app.dirty || publish)) await app.binding.checkpoint?.(app.id, publish)
      app.dirty = false
      app.error = undefined
    } catch (error) {
      app.error = errorMessage(error)
      throw error
    }
  }

  private detach(app: Application) {
    app.dirty = true
    this.revoke(app)
    const epoch = app.epoch
    void this.transition(() => this.exclusive(async () => {
      if (app === this.app && app.epoch === epoch && app.dirty) await this.handoff(app, false)
    })).catch((error: unknown) => { app.error = errorMessage(error) })
  }

  async control(id: string, browser: BrowserIdentity, epoch: number, action: 'take' | 'renew' | 'release' | 'save' | 'checkpoint' | 'close' | 'discard') {
    const app = this.access(id, browser, epoch)
    if (action !== 'renew') app.lastSeen = Date.now()
    switch (action) {
      case 'take':
        if (app.leaseUntil) throw new Error(stale)
        this.revoke(app)
        app.takeoverEpoch = app.epoch
        this.renew(app)
        break
      case 'renew':
        if (app.leaseUntil <= Date.now()) throw new Error(stale)
        this.renew(app)
        break
      case 'release': case 'save': case 'checkpoint':
        await this.transition(() => this.handoff(app, action === 'save', action === 'release'))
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
      if (checkpoint && (app.leaseUntil || app.dirty)) await this.handoff(app, false)
      if (checkpoint) await app.binding.beforeClose?.(app.id)
      this.revoke(app)
      await this.worker?.desktop({ session: app.id, engine: app.app, action: 'close' })
      this.app = undefined
      this.changed()
    })
  }

  private async monitor() {
    const app = this.app
    if (!app) return
    try { await this.worker?.desktop({ session: app.id, engine: app.app, action: 'ping' }, {}) }
    catch (error) {
      this.revoke(app)
      this.app = undefined
      this.changed()
      throw error
    }
    if (app.leaseUntil && app.leaseUntil <= Date.now()) await this.transition(() => this.handoff(app, false))
    if (!app.stop && !app.leaseUntil && Date.now() - app.lastSeen >= streamIdleMs) {
      // Respect save dialogs and unpublished private copies, including on idle expiry.
      app.lastSeen = Date.now()
      await this.stop(app, true)
    }
  }

  async close() {
    clearInterval(this.timer)
    await this.exclusive(async () => {
      const app = this.app
      if (!app) return
      try { if (app.leaseUntil || app.dirty) await this.transition(() => this.handoff(app, false)) }
      finally { await this.stop(app) }
    })
  }
}
