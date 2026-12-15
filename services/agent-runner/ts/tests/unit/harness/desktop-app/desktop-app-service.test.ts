import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopWorker } from '../../../../src/core/contract/desktop-app.js'
import { ProjectApplications } from '../../../../src/harness/creativity-3d/desktop-binding.js'
import { storeFor } from '../../../../src/harness/creativity-3d/creativity-service.js'
import type { DesignProject, ProjectStore, Source } from '../../../../src/harness/creativity-3d/project.js'
import { DesktopAppService, state } from '../../../../src/harness/desktop-app/desktop-app-service.js'

describe('Native Application Streaming', () => {
  let cwd: string, store: ProjectStore, project: DesignProject, source: Source, service: DesktopAppService
  let projects: ProjectApplications
  const browser = { principal: randomUUID(), tab: randomUUID() }
  const checkpoint = vi.fn<() => Promise<void>>()
  const run = vi.fn<DesktopWorker['desktop']>()
  const interact = vi.fn<DesktopWorker['interact']>()
  const connect = vi.fn(() => new Socket())
  const worker = { catalog: () => Promise.resolve([{ id: 'blender', kind: 'project' as const, name: 'Blender', extensions: ['blend'], description: 'Studio' }]), desktop: run, connect, interact }
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'native-app-'))
    store = await storeFor({ provider: 'standalone', cwd }, randomUUID())
    const folder = await store.staging()
    await writeFile(join(folder, 'source.blend'), 'model')
    const asset = await store.asset(folder, 'source.blend')
    source = { id: randomUUID(), title: 'Body', engine: 'blender', offset: [0, 0, 0], unit: 'mm', source: asset, preview: asset }
    const head = { id: randomUUID(), revision: 1, summary: 'Base', createdAt: new Date().toISOString(), actor: 'user' as const, sources: [source] }
    project = { id: store.id, title: 'Project', head, history: [head], receipts: [], outputs: [] }
    run.mockReset().mockResolvedValue(undefined)
    checkpoint.mockReset().mockResolvedValue(undefined)
    interact.mockReset()
    connect.mockClear()
    vi.useFakeTimers()
    service = new DesktopAppService(worker)
    projects = new ProjectApplications(service, checkpoint)
  })

  afterEach(async () => {
    vi.useRealTimers()
    await service.close()
    await rm(cwd, { recursive: true, force: true })
  })

  it('counts ten minutes from the last viewer, not from startup, pings, event subscribers or tickets', async () => {
    const app = await projects.open(store, project, source, 'session', browser)
    const events = vi.fn()
    const unsubscribe = service.subscribe(events)
    const watch = (mode: 'watch' | 'preview') => {
      const { token } = service.ticket(app.id, browser, app.epoch, mode)
      let leave!: () => void
      service.consume(app.id, browser.principal, token)((socket, closed) => {
        socket.destroy()
        leave = closed
        return vi.fn()
      })
      expect(connect).toHaveBeenLastCalledWith(app.id, mode)
      return leave
    }
    const leave = watch('preview')
    await vi.advanceTimersByTimeAsync(700_000)
    expect(service.active).toBe(app)
    leave()
    await vi.advanceTimersByTimeAsync(595_000)
    const close = watch('watch')
    leave()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(service.active).toBe(app)
    close()
    await vi.advanceTimersByTimeAsync(599_999)
    service.ticket(app.id, browser, app.epoch, 'preview')
    expect(service.active).toBe(app)
    await vi.advanceTimersByTimeAsync(1)
    expect(service.active).toBeUndefined()
    expect(events).toHaveBeenCalledTimes(2)
    unsubscribe()
  })

  it('preserves unpublished files when an idle close cannot proceed', async () => {
    const beforeClose = vi.fn(() => Promise.reject(new Error('Save the private copy')))
    const app = await service.open('blender', { key: 'key', workspace: cwd, metadata: () => ({}), beforeClose }, 'session', browser)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(beforeClose).toHaveBeenCalledOnce()
    expect(service.active).toBe(app)
    expect(app.error).toContain('Save the private copy')
    expect(run.mock.calls.some(([command]) => command.action === 'close')).toBe(false)
  })

  it('does not enqueue takeover behind a render or grant it later', async () => {
    const app = await projects.open(store, project, source, 'session', browser)
    let finish!: () => void
    const wait = new Promise<void>(resolve => { finish = resolve })
    const busy = service.exclusive(() => wait)
    try {
      await expect(service.once(browser, randomUUID(), 'take',
        () => service.control(app.id, browser, app.epoch, 'take'), { id: app.id, epoch: app.epoch })).rejects.toThrow('BUSY')
    } finally { finish() }
    await busy
    expect(app.leaseUntil).toBe(0)
  })

  it('preempts an active gesture, waits for button release and requires a fresh observation after handoff', async () => {
    const app = await projects.open(store, project, source, 'session', browser)
    const { id, epoch } = app
    const frame = { width: 1280, height: 800, dialog: false, ax: '0 frame Blender' } as const
    interact.mockResolvedValue(frame)
    await service.interact('session', { id })
    const action = { type: 'drag', x: 10, y: 40, to: { x: 140, y: 40 } } as const
    const actions = [action, { type: 'key', key: 's' } as const]
    const act = (expectedEpoch: number) => service.interact('session', { id, expectedEpoch, actions })
    const take = (identity = browser, version = epoch) => service.once(identity, randomUUID(), 'take',
      () => service.control(id, identity, version, 'take'), { id, epoch: version })
    let signal!: AbortSignal
    let drained!: () => void
    interact.mockImplementationOnce((_, pending) => new Promise(resolve => {
      signal = pending
      drained = () => resolve(frame)
    }))
    const running = act(epoch)
    await Promise.resolve()
    await expect(take({ ...browser, tab: randomUUID() })).rejects.toThrow('NOT_FOUND')
    await expect(take(browser, epoch + 1)).rejects.toThrow('VERSION_CONFLICT')
    expect(signal.aborted).toBe(false)
    await expect(act(epoch)).rejects.toThrow('BUSY')
    const held = take()
    expect(signal.aborted).toBe(true)
    expect(app.leaseUntil).toBe(0)
    await expect(act(epoch)).rejects.toThrow('BUSY')
    drained()
    await expect(running).rejects.toThrow('The user has taken control')
    await expect(held).resolves.toMatchObject({ owner: 'human' })
    await expect(act(epoch)).rejects.toThrow('CONTROL_HELD')
    await expect(projects.writable(store)).rejects.toThrow('CONTROL_HELD')
    await expect(service.closeForAgent(id, 'session')).rejects.toThrow('CONTROL_HELD')
    interact.mockResolvedValueOnce(frame)
    await expect(service.interact('session', { id })).resolves.toMatchObject({ owner: 'human', ...frame })
    await service.control(id, browser, app.epoch, 'release')
    await expect(act(app.epoch)).rejects.toThrow('observe')
    interact.mockResolvedValueOnce(frame)
    await service.interact('session', { id })
    await expect(act(epoch)).rejects.toThrow('VERSION_CONFLICT')
    await expect(act(app.epoch)).resolves.toMatchObject({ id, owner: 'agent' })
    expect(interact.mock.calls.filter(([command]) => command.action === 'act')).toHaveLength(2)
    expect(interact).toHaveBeenLastCalledWith({ engine: app.app, session: id, action: 'act', actions, screenshot: false }, expect.any(AbortSignal))
  })

  it('requires observation after a partial batch and never replays its input', async () => {
    const { id, epoch } = await projects.open(store, project, source, 'session', browser)
    const frame = { width: 1280, height: 800, dialog: false, ax: '0 frame Blender' }
    interact.mockResolvedValue(frame)
    await service.interact('session', { id })
    const act = () => service.interact('session', { id, expectedEpoch: epoch,
      actions: [{ type: 'click', element: 2 }, { type: 'type', text: 'Updated', element: 4 }] })
    interact.mockRejectedValueOnce(new Error('Window changed'))
    await expect(act()).rejects.toThrow('Window changed')
    await expect(act()).rejects.toThrow('VERSION_CONFLICT')
    expect(interact).toHaveBeenCalledTimes(2)
    await service.interact('session', { id, screenshot: true })
    await expect(act()).resolves.toMatchObject({ ...frame, dirty: true })
  })

  it('only skips a checkpoint for a proven clean, ordinary handoff', async () => {
    const unchanged = vi.fn(() => Promise.resolve(true))
    const save = vi.fn(() => Promise.resolve())
    const app = await service.open('blender', { key: 'key', workspace: cwd, metadata: () => ({}), unchanged, checkpoint: save }, 'session', browser)
    const action = (name: 'take' | 'release' | 'save') => service.control(app.id, browser, app.epoch, name)
    for (let i = 0; i < 3; ++i) {
      await action('take')
      expect(app.dirty).toBe(false)
      expect(() => service.ticket(app.id, browser, app.epoch, 'preview')).toThrow('VERSION_CONFLICT')
      await action('release')
    }
    expect(save).not.toHaveBeenCalled()
    unchanged.mockResolvedValueOnce(false)
    await action('take')
    await action('release')
    expect(save).toHaveBeenCalledWith(app.id, false)
    await action('take')
    await action('save')
    expect(save).toHaveBeenLastCalledWith(app.id, true)
    await action('take')
    await vi.advanceTimersByTimeAsync(30_001)
    expect(save).toHaveBeenCalledTimes(3)
    expect(unchanged).toHaveBeenCalledTimes(4)
  })

  it('binds an attachment to the browser, tab, single-use ticket and control epoch', async () => {
    const app = await projects.open(store, project, source, 'session', browser)
    expect(() => service.status(app.id, { ...browser, tab: randomUUID() })).toThrow('NOT_FOUND')
    const thumbnail = service.ticket(app.id, browser, app.epoch, 'preview')
    const delayed = service.consume(app.id, browser.principal, thumbnail.token)
    const observe = service.ticket(app.id, browser, app.epoch, 'watch')
    expect(delayed(vi.fn())).toBe(false)
    expect(() => service.consume(app.id, randomUUID(), observe.token)).toThrow('NOT_FOUND')
    const attach = service.consume(app.id, browser.principal, observe.token)
    expect(() => service.consume(app.id, browser.principal, observe.token)).toThrow('NOT_FOUND')
    const stop = vi.fn()
    expect(attach(socket => { socket.destroy(); return stop })).toBe(true)
    expect(connect).toHaveBeenCalledWith(app.id, 'watch')
    await expect(projects.open(store, project, source, 'session', { ...browser, tab: randomUUID() })).rejects.toThrow('BUSY')
    const previous = app.epoch
    await service.control(app.id, browser, previous, 'take')
    expect(stop).toHaveBeenCalledOnce()
    expect(() => service.ticket(app.id, browser, previous, 'watch')).toThrow('VERSION_CONFLICT')
    expect(() => service.ticket(app.id, browser, app.epoch, 'watch')).toThrow('VERSION_CONFLICT')
    const input = service.ticket(app.id, browser, app.epoch, 'input')
    const late = service.consume(app.id, browser.principal, input.token)
    await service.control(app.id, browser, app.epoch, 'release')
    expect(late(vi.fn())).toBe(false)
    expect(checkpoint).toHaveBeenCalledWith(app, false)
    const expires = service.ticket(app.id, browser, app.epoch, 'watch')
    await vi.advanceTimersByTimeAsync(15_001)
    expect(() => service.consume(app.id, browser.principal, expires.token)).toThrow('NOT_FOUND')
  })

  it('releases input on disconnect, checks the lease during a blocked operation and evicts only clean sessions', async () => {
    const app = await projects.open(store, project, source, 'session', browser)
    const connectInput = async () => {
      await service.control(app.id, browser, app.epoch, 'take')
      const { token } = service.ticket(app.id, browser, app.epoch, 'input')
      const attach = service.consume(app.id, browser.principal, token)
      const stop = vi.fn()
      let disconnect: () => void = () => { throw new Error('Not connected') }
      attach((socket, close) => { socket.destroy(); disconnect = close; return stop })
      expect(connect).toHaveBeenLastCalledWith(app.id, 'input')
      return { stop, disconnect }
    }
    const first = await connectInput()
    await expect(projects.writable(store)).rejects.toThrow('CONTROL_HELD')
    first.disconnect()
    expect(state(app).owner).toBe('agent')
    await service.exclusive(() => undefined)
    expect(checkpoint).toHaveBeenCalledOnce()
    const second = await connectInput()
    await vi.advanceTimersByTimeAsync(20_000)
    await service.control(app.id, browser, app.epoch, 'renew')
    let resume: () => void = () => { throw new Error('No pending operation') }
    const running = service.exclusive(() => new Promise<void>(resolve => { resume = resolve }))
    await vi.advanceTimersByTimeAsync(25_000)
    expect(second.stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5_001)
    expect(second.stop).toHaveBeenCalledOnce()
    expect(state(app).owner).toBe('agent')
    resume()
    await running
    await service.exclusive(() => undefined)
    expect(checkpoint).toHaveBeenCalledTimes(2)
    expect(await projects.writable(store)).toBe(app)
    await expect(projects.writable(store, randomUUID())).rejects.toThrow('BUSY')
    await service.stop(app)
    await projects.open(store, project, source)
    await projects.writable(store, randomUUID())
    expect(projects.current(store)).toBeUndefined()
  })

  it('can replace a clean internal process but never a conversation stream or uncheckpointed work', async () => {
    const internal = await projects.open(store, project, source)
    const binding = { key: 'new', workspace: 'new', metadata: () => ({}) }
    internal.dirty = true
    await expect(service.open('blender', binding, 'session')).rejects.toThrow('CONTROL_HELD')
    internal.dirty = false
    const visible = await service.open('blender', binding, 'session')
    expect(visible.id).not.toBe(internal.id)
    await expect(service.evictDetached()).rejects.toThrow('BUSY')
    expect(service.active).toBe(visible)
  })

  it('retains control errors for recovery, and forgets a dead process', async () => {
    const app = await projects.open(store, project, source, 'session', browser)
    await service.control(app.id, browser, app.epoch, 'take')
    checkpoint.mockRejectedValueOnce(new Error('Close the dialog'))
    await expect(service.control(app.id, browser, app.epoch, 'save')).rejects.toThrow('Close the dialog')
    expect(state(app)).toMatchObject({ error: 'Close the dialog', dirty: true, owner: 'agent' })
    await expect(projects.writable(store)).rejects.toThrow('CONTROL_HELD')
    await service.control(app.id, browser, app.epoch, 'checkpoint')
    expect(state(app)).toMatchObject({ dirty: false, error: undefined })
    run.mockRejectedValueOnce(new Error('Application exited'))
    await vi.advanceTimersByTimeAsync(5100)
    expect(projects.current(store)).toBeUndefined()
  })

  it('allows observation during a render but fences off tickets during handoff and close', async () => {
    const app = await projects.open(store, project, source, 'session', browser)
    const observe = () => service.observe(() => service.ticket(app.id, browser, app.epoch, 'watch'))
    let finish!: () => void
    const wait = new Promise<void>(resolve => { finish = resolve })
    const busy = service.exclusive(() => wait)
    try {
      expect(await service.observe(() => service.status(app.id, browser))).toMatchObject({ owner: 'agent' })
      expect(await observe()).toMatchObject({ owner: 'agent', epoch: 1 })
    } finally { finish() }
    await busy
    await service.control(app.id, browser, app.epoch, 'take')
    let resume!: () => void
    checkpoint.mockImplementationOnce(() => new Promise<void>(resolve => { resume = resolve }))
    const saving = service.exclusive(() => service.control(app.id, browser, app.epoch, 'save'))
    await vi.advanceTimersByTimeAsync(1)
    // A render already queued behind the checkpoint must not delay the next
    // observer once control is stable.
    let finishRender!: () => void
    const render = new Promise<void>(resolve => { finishRender = resolve })
    const rendering = service.exclusive(() => render)
    const ticket = observe()
    expect(app.ticket).toBeUndefined()
    resume()
    await saving
    try {
      await vi.advanceTimersByTimeAsync(1)
      expect(await Promise.race([ticket, Promise.resolve('blocked')])).toMatchObject({ owner: 'agent', dirty: false })
    } finally { finishRender(); await rendering }
    run.mockImplementationOnce(() => new Promise(resolve => { resume = () => resolve() }))
    const close = service.exclusive(() => service.stop(app))
    await vi.advanceTimersByTimeAsync(1)
    const late = observe()
    expect(app.ticket).toBeUndefined()
    resume()
    await close
    await expect(late).rejects.toThrow('NOT_FOUND')
  })

  it('deduplicates a retry and rejects reusing the same request for a different operation', async () => {
    const change = vi.fn(() => Promise.resolve({ epoch: 2 }))
    const requestId = randomUUID()
    const first = service.once(browser, requestId, 'take', change)
    const retry = service.once(browser, requestId, 'take', change)
    expect(await retry).toEqual(await first)
    expect(change).toHaveBeenCalledOnce()
    await expect(service.once(browser, requestId, 'save', change)).rejects.toThrow('VERSION_CONFLICT')
  })
})
