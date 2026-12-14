import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreativityEngine } from '../../../../src/core/contract/creativity-3d.js'
import { storeFor } from '../../../../src/harness/creativity-3d/creativity-service.js'
import type { DesignProject, ProjectStore, Source } from '../../../../src/harness/creativity-3d/project.js'
import { NativeApplicationService, state } from '../../../../src/harness/native-application/native-application.js'

describe('Native Application Streaming', () => {
  let cwd: string, store: ProjectStore, project: DesignProject, source: Source, service: NativeApplicationService
  const browser = { principal: randomUUID(), tab: randomUUID() }
  const checkpoint = vi.fn<() => Promise<void>>()
  const run = vi.fn<CreativityEngine['run']>()
  const connect = vi.fn(() => new Socket())
  const worker = { available: () => Promise.resolve(true), run, connect }
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'native-app-'))
    store = await storeFor({ provider: 'standalone', cwd }, randomUUID())
    const folder = await store.staging()
    await writeFile(join(folder, 'source.blend'), 'model')
    const asset = await store.asset(folder, 'source.blend')
    source = { id: randomUUID(), title: 'Body', engine: 'blender', offset: [0, 0, 0], unit: 'mm', source: asset, preview: asset }
    const head = { id: randomUUID(), revision: 1, summary: 'Base', createdAt: new Date().toISOString(), actor: 'user' as const, sources: [source] }
    project = { id: store.id, title: 'Project', head, history: [head], receipts: [], outputs: [] }
    run.mockReset().mockResolvedValue({})
    checkpoint.mockReset().mockResolvedValue(undefined)
    connect.mockClear()
    vi.useFakeTimers()
    service = new NativeApplicationService(worker, checkpoint)
  })

  afterEach(async () => {
    vi.useRealTimers()
    await service.close()
    await rm(cwd, { recursive: true, force: true })
  })

  it('binds an attachment to the browser, tab, single-use ticket and control epoch', async () => {
    const app = await service.open(store, project, source, browser)
    expect(() => service.status(app.id, { ...browser, tab: randomUUID() })).toThrow('NOT_FOUND')
    const observe = service.ticket(app.id, browser, app.epoch)
    expect(() => service.consume(app.id, randomUUID(), observe.token)).toThrow('NOT_FOUND')
    const attach = service.consume(app.id, browser.principal, observe.token)
    expect(() => service.consume(app.id, browser.principal, observe.token)).toThrow('NOT_FOUND')
    const stop = vi.fn()
    expect(attach(socket => { socket.destroy(); return stop })).toBe(true)
    expect(connect).toHaveBeenCalledWith(app.id, 'watch')
    await expect(service.open(store, project, source, { ...browser, tab: randomUUID() })).rejects.toThrow('BUSY')
    const previous = app.epoch
    await service.control(app.id, browser, previous, 'take')
    expect(stop).toHaveBeenCalledOnce()
    expect(() => service.ticket(app.id, browser, previous)).toThrow('VERSION_CONFLICT')
    const input = service.ticket(app.id, browser, app.epoch)
    const late = service.consume(app.id, browser.principal, input.token)
    await service.control(app.id, browser, app.epoch, 'release')
    expect(late(vi.fn())).toBe(false)
    expect(checkpoint).toHaveBeenCalledWith(app, false)
    const expires = service.ticket(app.id, browser, app.epoch)
    await vi.advanceTimersByTimeAsync(15_001)
    expect(() => service.consume(app.id, browser.principal, expires.token)).toThrow('NOT_FOUND')
  })

  it('releases input on disconnect, checks the lease during a blocked operation and evicts only clean sessions', async () => {
    const app = await service.open(store, project, source, browser)
    const connectInput = async () => {
      await service.control(app.id, browser, app.epoch, 'take')
      const { token } = service.ticket(app.id, browser, app.epoch)
      const attach = service.consume(app.id, browser.principal, token)
      const stop = vi.fn()
      let disconnect: () => void = () => { throw new Error('Not connected') }
      attach((socket, close) => { socket.destroy(); disconnect = close; return stop })
      expect(connect).toHaveBeenLastCalledWith(app.id, 'input')
      return { stop, disconnect }
    }
    const first = await connectInput()
    await expect(service.writable(store)).rejects.toThrow('CONTROL_HELD')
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
    expect(await service.writable(store)).toBe(app)
    await service.writable(store, randomUUID())
    expect(service.current(store)).toBeUndefined()
  })

  it('retains control errors for recovery, and forgets a dead process', async () => {
    const app = await service.open(store, project, source, browser)
    await service.control(app.id, browser, app.epoch, 'take')
    checkpoint.mockRejectedValueOnce(new Error('Close the dialog'))
    await expect(service.control(app.id, browser, app.epoch, 'save')).rejects.toThrow('Close the dialog')
    expect(state(app)).toMatchObject({ error: 'Close the dialog', dirty: true, owner: 'agent' })
    await expect(service.writable(store)).rejects.toThrow('CONTROL_HELD')
    await service.control(app.id, browser, app.epoch, 'checkpoint')
    expect(state(app)).toMatchObject({ dirty: false, error: undefined })
    run.mockRejectedValueOnce(new Error('Application exited'))
    await vi.advanceTimersByTimeAsync(5100)
    expect(service.current(store)).toBeUndefined()
  })

  it('allows observation during a render but fences off tickets during handoff and close', async () => {
    const app = await service.open(store, project, source, browser)
    const observe = () => service.observe(() => service.ticket(app.id, browser, app.epoch))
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
    run.mockImplementationOnce(() => new Promise(resolve => { resume = () => resolve({}) }))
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
