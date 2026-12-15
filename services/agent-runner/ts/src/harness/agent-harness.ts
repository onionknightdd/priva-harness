import { randomUUID } from 'node:crypto'

import type {
  AgentProvider,
  AgentRuntime,
  ProviderId,
  ProviderRunSpec,
  SessionRef,
  SessionTarget,
  TurnContext,
} from '../core/contract/agent-provider.js'
import type { DataRecorder } from '../core/contract/data-recorder.js'
import type { TerminalElicitation, TerminalQuestion, TerminalSessionState } from '../core/contract/terminal-service.js'
import { isRunResultEvent, type AgentEvent, type StreamFrame } from '../core/event/agent-event.js'
import { emptyContextUsage, type ContextUsage } from '../core/resource/context-usage.js'
import type { RunSource } from '../core/usage/data-store.js'
import { foldThread } from '../core/thread/fold-thread.js'
import type { InteractionResponse } from '../core/resource/interaction.js'
import { contextTagForWindow, DEFAULT_CONTEXT_WINDOW } from '../core/resource/model-context.js'
import { applyModelContext, splitModelContext } from '../core/resource/model-profile.js'
import { SessionError, sessionRefKey } from '../core/resource/session.js'
import type { SlashCommand } from '../core/resource/slash-command.js'
import { userTurnFromText, type UserTurn } from '../core/run/user-turn.js'
import { errorMessage } from '../core/util/errors.js'
import { PLATFORM_INSTRUCTIONS } from './prompt/platform-instructions.js'
import { consumeRunEvents } from './run/consume-run-events.js'
import { EnvelopeStamper } from './run/envelope-stamper.js'
import type { LiveRun } from './run/live-run.js'
import type { LiveRunRegistry } from './run/live-run-registry.js'
import { RunLedger } from './run/run-ledger.js'
import { WarmRuntimePool } from './run/warm-runtime-pool.js'
import { SessionRunModes } from './session/session-run-mode.js'
import type { SessionService } from './session/session-service.js'
import { SessionStream } from './session/session-stream.js'
import { DEFAULT_TERMINAL_SIZE, type SessionTerminals, type TerminalSize } from './terminal/session-terminals.js'
import { TerminalChatSessions } from './terminal/terminal-chat-sessions.js'
import { TerminalHistoryMirror } from './terminal/terminal-history-mirror.js'
import { readTerminalUsage, terminalUsageDelta } from './terminal/terminal-run-usage.js'

const STREAM_REPLAY_LIMIT = 4096
// How long a session nobody is viewing or running keeps its thread in memory.
const STREAM_IDLE_MS = 10 * 60 * 1000

export interface AgentHarnessOptions {
  readonly providers: Readonly<Record<ProviderId, AgentProvider>>
  readonly cwd: string
  readonly liveRuns?: LiveRunRegistry
  readonly sessions?: SessionService
  readonly recorder?: DataRecorder
  readonly pool?: WarmRuntimePool
}

export interface AgentRunOptions {
  // Who initiated the turn; recorded with every usage fact so totals can be
  // split by entry point. Required so a new caller cannot forget it.
  readonly source: RunSource
  readonly runId?: string
  readonly session?: SessionTarget
  readonly keepRuntimeWarm?: boolean
}

export interface ListSlashCommandsOptions {
  readonly provider: ProviderId
  readonly cwd: string
  readonly spec?: ProviderRunSpec
}

export interface SlashCommandCatalog {
  readonly harness: ProviderId
  readonly cwd: string
  readonly commands: readonly SlashCommand[]
}

export class AgentHarness {
  private readonly configuring = new Map<string, Promise<void>>()
  private readonly pumps = new Map<LiveRun, Promise<void>>()
  private readonly runModes: SessionRunModes
  private readonly liveRuns: LiveRunRegistry | undefined
  private readonly pool: WarmRuntimePool | undefined
  private readonly streams = new Map<string, SessionStream>()
  private readonly loadingStreams = new Map<string, Promise<SessionStream>>()
  private readonly terminalHistories = new Map<string, { mirror: TerminalHistoryMirror; ready: Promise<void>; viewers: number }>()
  private terminalChats: TerminalChatSessions | undefined
  private terminals: SessionTerminals | undefined
  private readonly sdkSessions = new Set<string>()
  private readonly openingTerminals = new Map<string, number>()
  // Skill names seen in the latest slash-command listing per provider. Used
  // to tell a "/skill" prompt from a path or an unknown command without
  // paying for a listing on every turn.
  private readonly knownSkills = new Map<ProviderId, Set<string>>()

  constructor(private readonly options: AgentHarnessOptions) {
    this.runModes = options.sessions?.runModes ?? new SessionRunModes()
    this.liveRuns = options.liveRuns
    options.sessions?.bindLiveThreadReader((ref) => this.streams.get(sessionRefKey(ref))?.snapshot().messages)
    options.sessions?.bindBackgroundReader((provider) => [...this.streams.values()].filter((stream) => stream.session.provider === provider).map((stream) => ({ sessionId: stream.session.id, tasks: stream.tasks.list() })))
    options.sessions?.bindNativeRunningReader((provider) => (this.terminalChats?.list(provider) ?? []).flatMap((chat) => chat.runId ? [{
      sessionId: chat.ref.id, runId: chat.runId, status: 'running' as const, startedAt: chat.startedAt ?? Date.now(),
      lastSeq: this.sessionStream(chat.ref).snapshot().seq, firstSeq: 0, firstUserUuid: null, pendingPermission: null, runMode: chat.runMode ?? 'code', harness: provider,
    }] : []))
    this.pool = options.pool ?? (
      options.liveRuns === undefined
        ? undefined
        : new WarmRuntimePool({
          onIdleEvents: (runtime, spec, session, events) => {
            this.promoteIdle(runtime, spec, session, events)
          },
        })
    )
  }

  sessionStream(ref: SessionRef): SessionStream {
    const key = sessionRefKey(ref)
    let stream = this.streams.get(key)
    if (!stream) {
      stream = new SessionStream(ref, [], STREAM_REPLAY_LIMIT, (tasks) => this.options.sessions?.saveBackgroundTasks(ref, tasks) ?? Promise.resolve())
      this.retainStream(key, stream)
    }
    return stream
  }

  /** The stream only if something already loaded it; never creates an empty one. */
  loadedSessionStream(ref: SessionRef): SessionStream | undefined {
    return this.streams.get(sessionRefKey(ref))
  }

  /**
   * Which driver currently writes the session. A live terminal owns it even
   * while idle; an SDK runtime owns it while running or kept warm in the pool.
   */
  async sessionActivity(ref: SessionRef): Promise<{ readonly driver: 'sdk' | 'terminal' | 'none'; readonly running: boolean }> {
    if (await this.terminals?.isAlive(ref)) {
      const chat = this.terminalChats?.list(ref.provider).find((item) => item.ref.id === ref.id)
      return { driver: 'terminal', running: chat?.runId !== undefined }
    }
    const running = this.liveForSession(ref) !== undefined
    if (running || this.sdkSessions.has(sessionRefKey(ref)) || this.pool?.peek(ref) !== undefined) return { driver: 'sdk', running }
    return { driver: 'none', running: false }
  }

  // Every session ever opened would otherwise keep its whole thread and replay
  // buffer for the life of the process. A released stream leaves the session
  // exactly as a restart would: its next viewer reloads it from the transcript.
  private retainStream(key: string, stream: SessionStream): void {
    const now = Date.now()
    for (const [otherKey, other] of this.streams) {
      if (now - other.lastActivityAt >= STREAM_IDLE_MS && other.dormant && !this.drives(other.session)) this.streams.delete(otherKey)
    }
    stream.onToolStarted = name => this.options.sessions?.resources.computer?.toolStarted(key, name)
    this.streams.set(key, stream)
  }

  /** Whether any in-memory driver or pending operation still refers to the session. */
  private drives(ref: SessionRef): boolean {
    const key = sessionRefKey(ref)
    return this.terminalChats?.has(ref) === true || this.pool?.peek(ref) !== undefined
      || this.liveRuns?.liveForSession(ref) !== undefined || this.terminalHistories.has(key)
      || this.sdkSessions.has(key) || this.configuring.has(key) || this.openingTerminals.has(key) || this.loadingStreams.has(key)
  }

  async loadSessionStream(ref: SessionRef): Promise<SessionStream> {
    const key = sessionRefKey(ref)
    const existing = this.streams.get(key)
    if (existing) return existing
    const loading = this.loadingStreams.get(key)
    if (loading) return loading
    const promise = (async () => {
      const [history, tasks, config] = await Promise.all([
        this.options.sessions?.thread(ref.provider, ref.id), this.options.sessions?.savedBackgroundTasks(ref),
        this.options.sessions?.configuration(ref),
      ])
      let stream = this.streams.get(key)
      if (!stream) {
        stream = new SessionStream(ref, history?.messages, STREAM_REPLAY_LIMIT,
          (tasks) => this.options.sessions?.saveBackgroundTasks(ref, tasks) ?? Promise.resolve(), tasks)
        this.retainStream(key, stream)
      }
      if (config && !stream.snapshot().config) stream.publish({ type: 'session.config', config })
      return stream
    })()
    this.loadingStreams.set(key, promise)
    try { return await promise } finally { this.loadingStreams.delete(key) }
  }

  async observeTerminalHistory(ref: SessionRef, cwd: string): Promise<() => Promise<void>> {
    const store = this.options.providers[ref.provider].sessions
    if (store.watch === undefined) return () => Promise.resolve()
    const key = sessionRefKey(ref)
    let entry = this.terminalHistories.get(key)
    if (entry === undefined) {
      const mirror = new TerminalHistoryMirror(store, this.sessionStream(ref), (items) => this.terminalChats?.history(ref, items))
      entry = { mirror, ready: mirror.start(cwd), viewers: 0 }
      this.terminalHistories.set(key, entry)
    }
    const current = entry
    current.viewers++
    let released = false
    const release = async () => {
      if (released) return
      released = true
      if (--current.viewers > 0) return
      // Capture the final record before releasing the last viewer. A new
      // viewer arriving during this read keeps the existing observer alive.
      await current.mirror.refresh()
      if (current.viewers > 0) return
      if (this.terminalHistories.get(key) === current) this.terminalHistories.delete(key)
      await current.mirror.stop()
    }
    try {
      await current.ready
      return release
    } catch (error) {
      await release()
      throw error
    }
  }

  configureTerminalChats(terminals: SessionTerminals, eventsUrl: (ref: SessionRef) => string): void {
    this.terminals = terminals
    this.terminalChats = new TerminalChatSessions({
      terminals, eventsUrl, stream: (ref) => this.sessionStream(ref),
      validateMode: async (ref, spec) => { await this.runModes.resolve({ kind: 'resume', session: ref }, spec) },
      resolveRebound: async (source, next, reason, spec) => {
        const base = { ...spec }
        delete base.runMode
        if (reason === 'resume') base.enabledPluginIds = (await this.options.sessions?.configuration(next))?.enabledPluginIds ?? []
        const target: SessionTarget = reason === 'resume' ? { kind: 'resume', session: next }
          : { kind: 'fork', source, sessionId: next.id }
        return this.runModes.resolve(target, base)
      },
      beforeOpen: async (ref) => {
        if (this.sdkSessions.has(sessionRefKey(ref)) || this.liveForSession(ref)) {
          throw new SessionError('session-busy', 'Wait for the current chat reply before opening Terminal')
        }
        await this.pool?.releaseSession(ref)
      },
      observe: (ref, cwd) => this.observeTerminalHistory(ref, cwd),
      refresh: async (ref) => {
        if (!terminals.isStructured(ref)) { await this.terminalHistories.get(sessionRefKey(ref))?.mirror.refresh(); return }
        try { this.sessionStream(ref).replaceHistory(foldThread(await this.options.providers[ref.provider].sessions.replay(ref))) }
        catch (error) { if (!(error instanceof SessionError && error.kind === 'session-not-found')) throw error }
      },
      ledger: (ref, runId, turn, spec, target) => {
        const knownSkills = this.knownSkills.get(spec.provider)
        return new RunLedger(this.options.recorder, { runId, spec, turn, source: 'web', sessionId: ref.id, sessionTarget: target,
          ...(knownSkills ? { knownSkills } : {}) })
      },
      accounting: async (ref) => {
        if (terminals.isStructured(ref)) return () => Promise.resolve({})
        const store = this.options.providers[ref.provider].sessions
        const before = await readTerminalUsage(store, ref)
        return async () => terminalUsageDelta(before, await readTerminalUsage(store, ref))
      },
      configured: (ref, spec, model) => this.recordCompleted(ref, spec, model),
    })
  }

  async openTerminal(target: SessionTarget, spec: ProviderRunSpec, size: TerminalSize, intent: 'run' | 'view' = 'run') {
    if (!this.terminalChats) throw new SessionError('invalid-request', 'Terminal driver is unavailable')
    const resolved = target.kind === 'resume' ? target : { ...target, sessionId: target.sessionId ?? randomUUID() }
    if (intent === 'view' && target.kind === 'resume' && this.options.sessions) {
      const saved = await this.options.sessions.configuration(target.session)
      spec = { ...spec, enabledPluginIds: saved?.enabledPluginIds ?? [] }
    }
    const key = sessionRefKey(resolved.kind === 'resume' ? resolved.session : { provider: spec.provider, id: resolved.sessionId })
    this.openingTerminals.set(key, (this.openingTerminals.get(key) ?? 0) + 1)
    try { return await this.terminalChats.open(resolved, await this.runModes.resolve(resolved, spec), size, intent) }
    finally {
      const remaining = (this.openingTerminals.get(key) ?? 1) - 1
      if (remaining) this.openingTerminals.set(key, remaining)
      else this.openingTerminals.delete(key)
    }
  }

  async submitTerminal(ref: SessionRef, turn: UserTurn, spec: ProviderRunSpec, runId: string): Promise<void> {
    if (!this.terminalChats) throw new SessionError('invalid-request', 'Terminal driver is unavailable')
    const resolved = await this.runModes.resolve({ kind: 'resume', session: ref }, spec)
    if (resolved.enabledPluginIds?.includes('openmotion')) await this.options.sessions?.recordMotionReferences(ref, turn.text, resolved.cwd)
    if (resolved.enabledPluginIds?.includes('creativity-3d')) await this.options.sessions?.recordCreativityReferences(ref, turn.text)
    await this.terminalChats.submit(ref, turn, resolved, runId)
  }

  async configureTerminal(ref: SessionRef, spec: ProviderRunSpec, requestId: string): Promise<void> {
    if (!this.terminalChats) throw new SessionError('invalid-request', 'Terminal driver is unavailable')
    if (!await this.terminals?.isAlive(ref)) {
      const saved = await this.options.sessions?.configuration(ref)
      const contextWindow = saved?.contextWindow ?? DEFAULT_CONTEXT_WINDOW
      await this.openTerminal({ kind: 'resume', session: ref }, { ...spec, contextWindow,
        model: applyModelContext(spec.model, contextTagForWindow(contextWindow)) }, DEFAULT_TERMINAL_SIZE)
    }
    await this.terminalChats.configure(ref, await this.runModes.resolve({ kind: 'resume', session: ref }, spec), requestId)
  }

  async configureSession(ref: SessionRef, spec: ProviderRunSpec, requestId: string): Promise<void> {
    if (this.options.providers[ref.provider].terminalLaunch) return this.configureTerminal(ref, spec, requestId)
    const key = sessionRefKey(ref)
    // Queue without blocking the socket: a running turn may still need an answer or abort.
    const previous = this.configuring.get(key) ?? Promise.resolve()
    const pending = previous.then(async () => {
      const live = this.liveRuns?.liveForSession(ref)
      const pumping = [...this.pumps].find(([run]) => run.provider === ref.provider && run.sessionId === ref.id)?.[1]
      await (pumping ?? live?.waitForComplete())
      const target = { kind: 'resume', session: ref } as const
      spec = await this.runModes.resolve(target, spec)
      const saved = await this.options.sessions?.configuration(ref)
      const open = async () => {
        const runtime = await this.options.providers[ref.provider].openSession(target, {
          ...spec, contextWindow: saved?.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
        })
        try { await runtime.applyRunSpec(spec); return runtime }
        catch (error) { await runtime.release('dispose'); throw error }
      }
      const runtime = this.pool
        ? await this.pool.acquire(ref, spec, open)
        : await open()
      try {
        const context = await runtime.getContextUsage()
        await this.recordCompleted(ref, spec, spec.model)
        this.sessionStream(ref).publish({ type: 'session.config', requestId, config: {
          model: spec.model, cwd: spec.cwd, contextWindow: spec.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
          context,
          enabledPluginIds: spec.enabledPluginIds ?? [],
          ...(spec.runMode ? { runMode: spec.runMode } : {}),
          ...(spec.profileId ? { profileId: spec.profileId } : {}), ...(spec.effort ? { effort: spec.effort } : {}),
        } })
      } finally {
        if (this.pool) await this.pool.recycle(runtime, spec, ref)
        else await runtime.release('dispose')
      }
    }).catch((error: unknown) => {
      this.sessionStream(ref).publish({ type: 'error', code: 'session.configure', requestId, message: errorMessage(error) })
    }).finally(() => { if (this.configuring.get(key) === pending) this.configuring.delete(key) })
    this.configuring.set(key, pending)
  }

  async terminalEvent(ref: SessionRef, state: TerminalSessionState): Promise<void> {
    if (!await this.terminals?.isAlive(ref)) return
    if ((await this.terminals?.state(ref))?.instanceId !== state.instanceId) return
    await this.terminalChats?.event(ref, state)
  }

  async sessionForTerminal(terminalId: string): Promise<SessionRef | undefined> {
    return this.terminals?.sessionForTerminal(terminalId)
  }

  async terminalQuestion(ref: SessionRef, question: TerminalQuestion, signal: AbortSignal): Promise<Record<string, unknown>> {
    if (!this.terminalChats || !await this.terminals?.isAlive(ref) || (await this.terminals?.state(ref))?.instanceId !== question.instanceId) {
      throw new SessionError('invalid-request', 'The terminal question belongs to an inactive process')
    }
    return this.terminalChats.question(ref, question, signal)
  }

  async terminalElicitation(ref: SessionRef, input: TerminalElicitation, signal: AbortSignal): Promise<Record<string, unknown>> {
    if (!this.terminalChats || !await this.terminals?.isAlive(ref) || (await this.terminals?.state(ref))?.instanceId !== input.instanceId) {
      throw new SessionError('invalid-request', 'The terminal elicitation belongs to an inactive process')
    }
    return this.terminalChats.elicitation(ref, input, signal)
  }

  async abortTerminal(ref: SessionRef, runId?: string): Promise<boolean> {
    return await this.terminalChats?.abort(ref, runId) ?? false
  }

  async terminalInput(ref: SessionRef, input: Uint8Array): Promise<void> { await this.terminalChats?.input(ref, input) }
  async terminalExited(ref: SessionRef, reason: string): Promise<void> {
    // A delayed close from an old browser attach can arrive after relaunch.
    if (await this.terminals?.isAlive(ref)) return
    await this.terminalChats?.exited(ref, reason)
  }

  async observeTerminalSession(ref: SessionRef): Promise<() => Promise<void>> {
    const state = await this.terminals?.state(ref)
    if (!state || !await this.terminals?.isAlive(ref)) return () => Promise.resolve()
    await this.loadSessionStream(ref)
    await this.terminalChats?.event(ref, state)
    return this.observeTerminalHistory(ref, state.cwd)
  }

  async stopTask(ref: SessionRef, taskId: string): Promise<void> {
    if (this.terminalChats && await this.terminals?.isAlive(ref)) {
      if (!this.sessionStream(ref).tasks.get(taskId)) throw new SessionError('invalid-request', 'Unknown background task')
      if (await this.terminals?.stopTask(ref, taskId)) return
      await this.terminalChats.manageTasks(ref)
      return
    }
    const runtime = this.pool?.peek(ref)
    if (!runtime?.stopTask) throw new SessionError('invalid-request', 'The task runtime is no longer available')
    const stream = this.sessionStream(ref)
    const task = stream.tasks.get(taskId)
    if (!task) throw new SessionError('invalid-request', 'Unknown background task')
    stream.publish({ type: 'task.updated', task: { ...task, stopRequested: true } })
    try { await runtime.stopTask(taskId) } catch (error) {
      stream.publish({ type: 'task.updated', task: { ...task, stopRequested: false } })
      throw error
    }
  }

  respondPermission(ref: SessionRef, response: InteractionResponse): void {
    if (this.terminalChats?.respondPermission(ref, response)) return
    const runtime = this.pool?.peek(ref)
    if (!runtime?.respondPermission) throw new SessionError('invalid-request', 'The interaction runtime is no longer available')
    runtime.respondPermission(response)
  }

  private publish(live: LiveRun, event: StreamFrame): void {
    if (event.sessionId || live.sessionId) {
      this.sessionStream({ provider: live.provider, id: event.sessionId ?? live.sessionId ?? '' }).publish(event, live.runId)
    }
    live.publish(event)
  }

  async launch(
    turn: UserTurn,
    spec: ProviderRunSpec,
    runOptions: AgentRunOptions,
  ): Promise<LiveRun> {
    const liveRuns = this.requireLiveRuns()
    const session = this.prepareSession(spec, runOptions.session)
    spec = await this.runModes.resolve(session, spec)
    this.rejectBusy(session)
    const runId = runOptions.runId ?? randomUUID()
    const abort = new AbortController()
    const live = liveRuns.create({
      runId,
      provider: spec.provider,
      cwd: spec.cwd,
      ...(spec.runMode ? { runMode: spec.runMode } : {}),
      abort,
    })
    this.bindPreparedSession(liveRuns, runId, session)
    const pumping = this.pumpLive(live, turn, spec, session, runOptions.source).finally(() => { this.pumps.delete(live) })
    this.pumps.set(live, pumping)
    return live
  }

  live(runId: string): LiveRun | undefined {
    return this.liveRuns?.get(runId)
  }

  liveForSession(ref: SessionRef): LiveRun | undefined {
    return this.liveRuns?.liveRunningForSession(ref)
  }

  listWarm(harness: ProviderId): readonly SessionRef[] {
    return [...this.pool?.listIdle().filter((session) => session.provider === harness) ?? [],
      ...this.terminalChats?.list(harness).filter((chat) => !chat.runId).map((chat) => chat.ref) ?? []]
  }

  async readContextUsage(ref: SessionRef, spec?: ProviderRunSpec): Promise<ContextUsage> {
    if (ref.id === '') return emptyContextUsage()
    if (this.terminals && await this.terminals.isAlive(ref)) return this.terminalChats?.status(ref)?.context ?? (await this.terminals.telemetry(ref, 0)).status?.context ?? emptyContextUsage()
    const runtime = this.pool?.peek(ref)
    if (runtime !== undefined) {
      try {
        return await runtime.getContextUsage()
      } catch {
        return emptyContextUsage()
      }
    }
    if (this.liveRuns?.liveRunningForSession(ref) !== undefined) {
      return emptyContextUsage()
    }
    if (spec === undefined) return emptyContextUsage()
    return await this.measureDetachedContextUsage(ref, spec)
  }

  private async measureDetachedContextUsage(
    ref: SessionRef,
    spec: ProviderRunSpec,
  ): Promise<ContextUsage> {
    spec = await this.runModes.resolve({ kind: 'resume', session: ref }, spec)
    const provider = this.options.providers[ref.provider]
    if (provider.measureContextUsage !== undefined) {
      try {
        return await provider.measureContextUsage(ref, spec)
      } catch {
        return emptyContextUsage()
      }
    }
    const runtime = await provider.openSession({ kind: 'resume', session: ref }, spec)
    try {
      return await runtime.getContextUsage()
    } catch {
      return emptyContextUsage()
    } finally {
      await runtime.release('dispose')
    }
  }

  async listSlashCommands(options: ListSlashCommandsOptions): Promise<SlashCommandCatalog> {
    if (options.provider === 'claude' && options.spec === undefined) {
      throw new SessionError(
        'invalid-request',
        'Claude slash command listing requires a model profile',
      )
    }
    const commands = await this.options.providers[options.provider].listSlashCommands({
      cwd: options.cwd,
      ...(options.spec === undefined ? {} : { spec: options.provider === 'claude'
        ? { ...options.spec, runMode: 'code', systemInstructions: PLATFORM_INSTRUCTIONS } : options.spec }),
    })
    this.rememberSkills(options.provider, commands)
    return {
      harness: options.provider,
      cwd: options.cwd,
      commands,
    }
  }

  abortLive(runId: string): void {
    this.liveRuns?.get(runId)?.abort.abort()
  }

  abortLiveFor(ref: SessionRef): void {
    this.liveRuns?.liveRunningForSession(ref)?.abort.abort()
  }

  async disposePool(): Promise<void> {
    await this.pool?.disposeAll()
    await this.terminalChats?.dispose()
    const histories = [...this.terminalHistories.values()]
    this.terminalHistories.clear()
    await Promise.all(histories.map(async ({ ready, mirror }) => { await ready; await mirror.stop() }))
    await Promise.all([...this.streams.values()].map((stream) => stream.flush()))
  }

  async invalidateResources(): Promise<void> {
    this.terminalChats?.invalidateResources()
    await this.pool?.invalidateResources()
  }

  async *run(
    turn: UserTurn,
    context: TurnContext,
    spec: ProviderRunSpec,
    runOptions: AgentRunOptions,
  ): AsyncIterable<StreamFrame> {
    const runId = runOptions.runId ?? randomUUID()

    const session = this.prepareSession(spec, runOptions.session)
    spec = await this.runModes.resolve(session, spec)
    const sdkRef = sessionRefOf(session)
    const sdkKey = sdkRef ? sessionRefKey(sdkRef) : undefined
    if (sdkKey) {
      if (this.sdkSessions.has(sdkKey) || this.openingTerminals.has(sdkKey)) throw new SessionError('session-busy', 'The session already has an active driver')
      this.sdkSessions.add(sdkKey)
    }
    const userTurn = userTurnFromText(turn.text)
    const attachments = turn.attachments ?? userTurn.attachments
    // Opened before the provider so a session that fails to open still counts
    // as a user turn that failed.
    const preassigned = sessionRefOf(session)?.id
    const knownSkills = this.knownSkills.get(spec.provider)
    const ledger = new RunLedger(this.options.recorder, {
      runId, spec, source: runOptions.source, sessionTarget: session,
      turn: { text: userTurn.text, ...(attachments ? { attachments } : {}) },
      ...(preassigned === undefined ? {} : { sessionId: preassigned }),
      ...(knownSkills === undefined ? {} : { knownSkills }),
    })
    try {
      const ref = sessionRefOf(session)
      if (ref && await this.terminals?.isAlive(ref)) {
        throw new SessionError('session-busy', 'This session is controlled by its terminal. Send through the session chat or close Terminal before using the SDK.')
      }
      const provider = this.options.providers[spec.provider]
      const poolKey = sessionRefOf(session)
      const pool = runOptions.keepRuntimeWarm === false ? undefined : this.pool
      const runtime = pool === undefined
        ? await provider.openSession(session, spec)
        : await pool.acquire(poolKey, spec, () => provider.openSession(session, spec))

      this.liveRuns?.attachSession(runId, runtime.session.id)
      ledger.attachSession(runtime.session.id)
      const stamper = new EnvelopeStamper(runId, spec.provider, Date.now, runtime.session.id)
      try {
        if (spec.enabledPluginIds?.includes('openmotion')) await this.options.sessions?.recordMotionReferences(runtime.session, userTurn.text, spec.cwd)
        if (spec.enabledPluginIds?.includes('creativity-3d')) await this.options.sessions?.recordCreativityReferences(runtime.session, userTurn.text)
        yield stamper.stamp({ type: 'session.config', config: {
          model: spec.model, cwd: spec.cwd, contextWindow: spec.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
          enabledPluginIds: spec.enabledPluginIds ?? [],
          ...(spec.runMode ? { runMode: spec.runMode } : {}), context: await runtime.getContextUsage(),
          ...(spec.profileId ? { profileId: spec.profileId } : {}), ...(spec.effort ? { effort: spec.effort } : {}),
        } })
        yield stamper.stamp({
          type: 'run.started', model: spec.model,
          userMessage: {
            id: `${runId}:user`, role: 'user', content: userTurn.text,
            ...(attachments ? { attachments } : {}),
            createdAt: new Date().toISOString(), status: 'complete',
          },
        })
        yield* this.forward(runtime, turn, context, spec, runId, stamper, ledger)
      } finally {
        if (pool === undefined || runtime.session.id === '') {
          await runtime.release('dispose')
        } else {
          await pool.recycle(runtime, spec, runtime.session)
        }
      }
    } catch (error) {
      ledger.crashed(error)
      throw error
    } finally {
      ledger.settle(context.signal.aborted)
      if (sdkKey) this.sdkSessions.delete(sdkKey)
    }
  }

  private async pumpLive(
    live: LiveRun,
    turn: UserTurn,
    spec: ProviderRunSpec,
    session: SessionTarget,
    source: RunSource,
  ): Promise<void> {
    let sawResult = false
    try {
      for await (const frame of this.run(turn, { signal: live.abort.signal }, spec, {
        source,
        runId: live.runId,
        session,
      })) {
        if (frame.sessionId !== undefined) {
          this.liveRuns?.attachSession(live.runId, frame.sessionId)
        }
        if (isRunResultEvent(frame)) sawResult = true
        this.publish(live, frame)
        if (sawResult) { live.complete(); this.liveRuns?.finish(live.runId) }
      }
    } catch (error) {
      if (!sawResult) {
        this.publish(live, live.stamp({
          type: 'run.failed',
          message: errorMessage(error),
          model: spec.model,
        }))
        sawResult = true
      }
    } finally {
      if (!sawResult) {
        this.publish(live, live.stamp(
          live.abort.signal.aborted
            ? { type: 'run.aborted', message: 'aborted', model: spec.model }
            : { type: 'run.failed', message: 'Run ended without a result', model: spec.model },
        ))
      }
      live.complete()
      this.liveRuns?.finish(live.runId)
    }
  }

  private promoteIdle(
    runtime: AgentRuntime,
    spec: ProviderRunSpec,
    session: SessionRef,
    events: readonly AgentEvent[],
  ): void {
    if (events.length === 0) return
    const liveRuns = this.liveRuns
    if (liveRuns === undefined) return
    const existing = liveRuns.liveRunningForSession(session)
    if (existing !== undefined) {
      this.publishInbound(existing, events, runtime, spec, session)
      return
    }
    if (!hasActiveInboundWork(events)) {
      for (const event of events) this.sessionStream(session).publish(event)
      return
    }
    this.pool?.claim(runtime)
    const runId = randomUUID()
    const abort = new AbortController()
    const live = liveRuns.create({
      runId,
      provider: spec.provider,
      cwd: spec.cwd,
      ...(spec.runMode ? { runMode: spec.runMode } : {}),
      abort,
    })
    liveRuns.attachSession(runId, session.id)
    abort.signal.addEventListener('abort', () => {
      void runtime.abort().catch((error: unknown) => this.publishInbound(live, [{ type: 'run.failed', message: errorMessage(error) }], runtime, spec, session))
    })
    const replyTo = events.find((event) => event.replyTo)?.replyTo
    this.publish(live, live.stamp({ type: 'run.started', model: spec.model, ...(replyTo ? { replyTo } : {}) }))
    this.publishInbound(live, events, runtime, spec, session)
  }

  private publishInbound(
    live: LiveRun,
    events: readonly AgentEvent[],
    runtime: AgentRuntime,
    spec: ProviderRunSpec,
    session: SessionRef,
  ): void {
    for (const [index, event] of events.entries()) {
      this.publish(live, live.stamp(event))
      if (!isRunResultEvent(event)) continue
      live.complete()
      this.liveRuns?.finish(live.runId)
      void this.pool?.recycle(runtime, spec, session)
      this.promoteIdle(runtime, spec, session, events.slice(index + 1))
      return
    }
  }

  private async *forward(
    runtime: AgentRuntime,
    turn: UserTurn,
    context: TurnContext,
    spec: ProviderRunSpec,
    runId: string,
    stamper: EnvelopeStamper,
    ledger: RunLedger,
  ): AsyncIterable<StreamFrame> {
    let finished = false
    try {
      for await (const event of consumeRunEvents(runtime.run(turn, context), {
        signal: context.signal,
      })) {
        this.liveRuns?.attachSession(runId, runtime.session.id)
        ledger.attachSession(runtime.session.id)
        if (event.type === 'run.completed') {
          await this.recordCompleted(runtime.session, spec, event.model)
        }
        ledger.observe(event)
        yield stamper.stamp(event)
        if (isRunResultEvent(event)) finished = true
      }
    } catch (error) {
      if (!finished) {
        ledger.crashed(error)
        yield stamper.stamp({
          type: 'run.failed',
          message: errorMessage(error),
          code: 'runtime_crash',
          ...(runtime.session.id === '' ? {} : { sessionId: runtime.session.id }),
          model: spec.model,
        })
      }
    }
  }

  private rememberSkills(provider: ProviderId, commands: readonly SlashCommand[]): void {
    const names = new Set<string>()
    for (const command of commands) {
      if (command.kind !== 'skill') continue
      names.add(command.name.toLowerCase())
      for (const alias of command.aliases ?? []) names.add(alias.toLowerCase())
    }
    this.knownSkills.set(provider, names)
  }

  private prepareSession(spec: ProviderRunSpec, session: SessionTarget | undefined): SessionTarget {
    const target = session ?? { kind: 'new', provider: spec.provider }
    if (spec.provider !== 'claude' || target.kind === 'resume') return target
    return { ...target, sessionId: target.sessionId ?? randomUUID() }
  }

  private bindPreparedSession(
    liveRuns: LiveRunRegistry,
    runId: string,
    session: SessionTarget,
  ): void {
    if (session.kind === 'new' && session.sessionId !== undefined) {
      liveRuns.attachSession(runId, session.sessionId)
    }
    if (session.kind === 'resume') {
      liveRuns.attachSession(runId, session.session.id)
    }
    if (session.kind === 'fork' && session.sessionId !== undefined) {
      liveRuns.attachSession(runId, session.sessionId)
    }
  }

  private rejectBusy(session: SessionTarget): void {
    const ref = sessionRefOf(session)
    if (ref && this.configuring.has(sessionRefKey(ref))) throw new SessionError('session-busy', 'Wait for the session configuration to finish applying')
    if (this.liveRuns === undefined) return
    if (session.kind === 'resume') {
      if (this.liveRuns.liveRunningForSession(session.session) !== undefined) {
        throw new SessionError('session-busy', 'Session has a live run')
      }
    }
    if (session.kind === 'new' && session.sessionId !== undefined) {
      if (this.liveRuns.liveRunningForSession({ provider: session.provider, id: session.sessionId }) !== undefined) {
        throw new SessionError('session-busy', 'Session has a live run')
      }
    }
  }

  private requireLiveRuns(): LiveRunRegistry {
    if (this.liveRuns === undefined) {
      throw new Error('Live run registry is required')
    }
    return this.liveRuns
  }

  private async recordCompleted(
    session: { provider: ProviderId; id: string },
    spec: ProviderRunSpec,
    modelId: string,
  ): Promise<void> {
    if (this.options.sessions === undefined || spec.profileId === undefined) return
    await this.options.sessions.recordRunCompleted(session, {
      profileId: spec.profileId,
      enabledPluginIds: spec.enabledPluginIds ?? [],
      modelId: splitModelContext(modelId).modelId ?? modelId,
      context: contextTagForWindow(spec.contextWindow),
    })
  }
}

function hasActiveInboundWork(events: readonly AgentEvent[]): boolean {
  return events.some((event) => {
    switch (event.type) {
      case 'assistant.delta':
      case 'assistant.thinking_delta':
      case 'assistant.block_start':
      case 'assistant.image_delta':
      case 'tool.started':
      case 'tool.input_delta':
      case 'assistant.message':
        return !('parentToolUseId' in event && event.parentToolUseId)
      case 'session.state':
        return event.state === 'running'
      default:
        return false
    }
  })
}

function sessionRefOf(session: SessionTarget): SessionRef | undefined {
  if (session.kind === 'resume') return session.session
  if (session.kind === 'new' && session.sessionId !== undefined) {
    return { provider: session.provider, id: session.sessionId }
  }
  if (session.kind === 'fork' && session.sessionId !== undefined) {
    return { provider: session.source.provider, id: session.sessionId }
  }
  return undefined
}

