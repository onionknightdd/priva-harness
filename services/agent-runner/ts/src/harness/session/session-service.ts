import { sentCreativityReferences } from '../creativity-3d/project.js'
import { SessionResources } from './session-resources.js'
import { sentMotionReferences } from '../motion/workspace.js'
import type { SessionConfiguration } from '../../core/event/agent-event.js'
import type { BackgroundTask } from '../../core/resource/background-task.js'
import { applyStreamFrame } from '../../core/thread/apply-stream-frame.js'
import { realpath, stat } from 'node:fs/promises'

import type {
  AgentProvider,
  ProviderId,
  ProviderRunSpec,
  SessionRef,
} from '../../core/contract/agent-provider.js'
import { emptyContextUsage } from '../../core/resource/context-usage.js'
import type { ContextUsage } from '../../core/resource/context-usage.js'
import { applyModelContext, splitModelContext } from '../../core/resource/model-profile.js'
import { rewriteProviderBaseUrl } from '../../core/resource/run-harness.js'
import type { SessionMetadataRepository } from '../../core/contract/session-metadata-repository.js'
import {
  DEFAULT_SESSION_LIST_LIMIT,
  MAX_SESSION_TAGS,
  normalizeSessionTags,
  resolveListedResponseModel,
  SessionError,
  SESSION_GROUP_PAGE_SIZE,
  sessionRefKey,
  tagColorsFor,
  uniqueProfileIdByModel,
  type ProviderSessionInfo,
  type RunMode,
  type SessionMessage,
  type SessionMetadataRecord,
  type SessionResponseModel,
} from '../../core/resource/session.js'
import { foldThread } from '../../core/thread/fold-thread.js'
import type { ThreadMessage } from '../../core/thread/thread.js'
import type { ModelProfileService } from '../config/model-profile-service.js'
import type { LiveRunRecord, LiveRunRegistry } from '../run/live-run-registry.js'
import { SessionRunModes } from './session-run-mode.js'
import { nextForkTitle, sessionStem } from './fork-session-title.js'
import { contextWindowForTag } from '../../core/resource/model-context.js'
import { taskIsInFlight } from '../../core/resource/background-task.js'

export interface SessionServiceOptions {
  readonly providers: Readonly<Record<ProviderId, AgentProvider>>
  readonly metadata: SessionMetadataRepository
  readonly liveRuns: LiveRunRegistry
  readonly modelProfiles: ModelProfileService
  readonly activeCwd: string
}

export interface SessionListQuery {
  readonly harness: ProviderId
  readonly cwd?: string
  readonly archived?: boolean
  readonly limit?: number
  readonly offset?: number
}

export interface SessionView {
  readonly sessionId: string
  readonly summary: string
  readonly lastModified: number
  readonly fileSize: number
  readonly customTitle: string | null
  readonly firstPrompt: string | null
  readonly gitBranch: string | null
  readonly cwd: string | null
  readonly sessionSource: 'project'
  readonly tag: string | null
  readonly tags: readonly string[]
  readonly tagColors: Readonly<Record<string, number>>
  readonly pinned: boolean
  readonly archived: boolean
  readonly parentSessionId: null
  readonly parentMessageUuid: null
  readonly forkCount: 0
  readonly origin: null
  readonly schedulerJobName: null
  readonly lastResponseModel: SessionResponseModel | null
  readonly runMode: RunMode
}

export interface SessionGroupView {
  readonly cwd: string
  readonly pinned: false
  readonly sessions: readonly SessionView[]
  readonly hasMore: boolean
}

export type SessionListResult =
  | { readonly kind: 'grouped'; readonly groups: readonly SessionGroupView[]; readonly activeCwd: string }
  | {
    readonly kind: 'flat'
    readonly cwd: string
    readonly sessions: readonly SessionView[]
    readonly total: number
    readonly limit: number
    readonly offset: number
  }
  | { readonly kind: 'archived'; readonly sessions: readonly SessionView[] }

export interface WarmSessionView {
  readonly sessionId: string
  readonly status: 'warm'
  readonly harness: ProviderId
}

export interface RunningSessionView {
  readonly sessionId: string | null
  readonly runId: string
  readonly status: 'running'
  readonly startedAt: number
  readonly lastSeq: number
  readonly firstSeq: number
  readonly firstUserUuid: null
  readonly pendingPermission: null
  readonly runMode: RunMode
  readonly harness: ProviderId
}

export interface SessionMessagesView {
  readonly messages: readonly SessionMessage[]
  readonly addDirs: readonly string[]
  readonly runMode: RunMode
  readonly liveRunId: string | null
  readonly liveSeq: number
  readonly liveFirstSeq: number
}

export interface SessionThreadView {
  readonly messages: readonly ThreadMessage[]
  readonly addDirs: readonly string[]
  readonly runMode: RunMode
  readonly liveRunId: string | null
}

export interface RecordRunCompletedInput {
  readonly enabledPluginIds?: readonly string[]
  readonly profileId: string
  readonly modelId: string
  readonly context: '1m' | null
}

export class SessionService {
  async configuration(ref: SessionRef): Promise<SessionConfiguration | undefined> {
    const metadata = await this.options.metadata.get(ref)
    const selected = metadata.lastResponseModel
    if (!selected) return undefined
    const info = await this.provider(ref.provider).sessions.read(ref)
    const contextWindow = contextWindowForTag(selected.model.capabilities.context)
    return {
      model: ref.provider === 'claude'
        ? applyModelContext(selected.model.id, selected.model.capabilities.context)
        : splitModelContext(selected.model.id).modelId ?? selected.model.id,
      ...(selected.profileId ? { profileId: selected.profileId } : {}),
      cwd: info.cwd ?? this.options.activeCwd,
      ...(metadata.runMode ? { runMode: metadata.runMode } : {}),
      contextWindow,
      enabledPluginIds: metadata.enabledPluginIds,
      context: { ...emptyContextUsage(), limit: contextWindow },
    }
  }
  private nativeRunningReader: ((harness: ProviderId) => readonly RunningSessionView[]) | undefined
  bindNativeRunningReader(read: NonNullable<SessionService['nativeRunningReader']>): void { this.nativeRunningReader = read }
  private liveThreadReader: ((ref: SessionRef) => readonly ThreadMessage[] | undefined) | undefined
  private backgroundReader: ((harness: ProviderId) => readonly { sessionId: string; tasks: readonly BackgroundTask[] }[]) | undefined
  bindLiveThreadReader(read: (ref: SessionRef) => readonly ThreadMessage[] | undefined): void { this.liveThreadReader = read }
  bindBackgroundReader(read: NonNullable<SessionService['backgroundReader']>): void { this.backgroundReader = read }
  listBackground(harness: ProviderId) { return this.backgroundReader?.(harness) ?? [] }
  async saveBackgroundTasks(ref: SessionRef, tasks: readonly BackgroundTask[]): Promise<void> {
    await this.options.metadata.upsert(ref, { backgroundTasks: tasks })
  }
  async savedBackgroundTasks(ref: SessionRef): Promise<readonly BackgroundTask[]> {
    return (await this.options.metadata.get(ref)).backgroundTasks
  }
  private warmListing: ((harness: ProviderId) => readonly SessionRef[]) | undefined
  private contextUsageReader:
    | ((ref: SessionRef, spec?: ProviderRunSpec) => Promise<ContextUsage>)
    | undefined

  readonly resources = new SessionResources()
  readonly runModes: SessionRunModes

  constructor(private readonly options: SessionServiceOptions) {
    this.runModes = new SessionRunModes(options.metadata)
  }

  bindWarmListing(listWarm: (harness: ProviderId) => readonly SessionRef[]): void {
    this.warmListing = listWarm
  }

  bindContextUsageReader(
    read: (ref: SessionRef, spec?: ProviderRunSpec) => Promise<ContextUsage>,
  ): void {
    this.contextUsageReader = read
  }

  async contextUsage(harness: ProviderId, sessionId: string): Promise<ContextUsage> {
    const ref = this.ref(harness, sessionId)
    const spec = await this.resolveContextUsageSpec(ref)
    return this.contextUsageReader?.(ref, spec) ?? Promise.resolve(emptyContextUsage())
  }

  async list(query: SessionListQuery): Promise<SessionListResult> {
    const provider = this.provider(query.harness)
    const listed = await provider.sessions.list(
      query.cwd === undefined ? {} : { cwd: query.cwd },
    )
    const views = await this.toViews(listed)
    const archived = query.archived === true
    const filtered = views.filter((session) => session.archived === archived)

    if (archived) {
      return {
        kind: 'archived',
        sessions: [...filtered].sort(compareLastModified),
      }
    }

    if (query.cwd !== undefined) {
      const limit = query.limit ?? DEFAULT_SESSION_LIST_LIMIT
      const offset = query.offset ?? 0
      const sorted = [...filtered].sort(compareSessions)
      return {
        kind: 'flat',
        cwd: query.cwd,
        sessions: sorted.slice(offset, offset + limit),
        total: sorted.length,
        limit,
        offset,
      }
    }

    return {
      kind: 'grouped',
      groups: groupSessions(filtered),
      activeCwd: this.options.activeCwd,
    }
  }

  listWarm(harness: ProviderId): readonly WarmSessionView[] {
    this.provider(harness)
    return (this.warmListing?.(harness) ?? [])
      .filter((session) => session.provider === harness && session.id !== '')
      .map((session) => ({
        sessionId: session.id,
        status: 'warm',
        harness: session.provider,
      }))
  }

  listRunning(harness: ProviderId): Promise<readonly RunningSessionView[]> {
    this.provider(harness)
    return Promise.resolve([...this.options.liveRuns.listActive(harness).map((record) => ({
      sessionId: record.sessionId,
      runId: record.runId,
      status: 'running' as const,
      startedAt: record.startedAt,
      lastSeq: record.lastSeq,
      firstSeq: record.firstSeq,
      firstUserUuid: null,
      pendingPermission: null,
      runMode: record.runMode,
      harness: record.provider,
    })), ...this.nativeRunningReader?.(harness) ?? []])
  }

  async messages(
    harness: ProviderId,
    sessionId: string,
    page?: { readonly limit?: number; readonly offset?: number },
  ): Promise<SessionMessagesView> {
    const ref = this.ref(harness, sessionId)
    const provider = this.provider(harness)
    const [messages, metadata, live] = await Promise.all([
      provider.sessions.messages(ref, page),
      this.options.metadata.get(ref),
      Promise.resolve(this.options.liveRuns.liveForSession(ref) ?? this.nativeRunningReader?.(harness).find((run) => run.sessionId === sessionId)),
    ])
    return {
      messages,
      addDirs: metadata.addDirs,
      runMode: metadata.runMode ?? 'code',
      liveRunId: live?.runId ?? null,
      liveSeq: live?.lastSeq ?? 0,
      liveFirstSeq: live?.firstSeq ?? 0,
    }
  }

  async thread(
    harness: ProviderId,
    sessionId: string,
    page?: { readonly limit?: number; readonly offset?: number },
  ): Promise<SessionThreadView> {
    const ref = this.ref(harness, sessionId)
    const provider = this.provider(harness)
    const [items, metadata, live] = await Promise.all([
      provider.sessions.replay(ref, page),
      this.options.metadata.get(ref),
      Promise.resolve(this.options.liveRuns.liveForSession(ref) ?? this.nativeRunningReader?.(harness).find((run) => run.sessionId === sessionId)),
    ])
    return {
      messages: this.liveThreadReader?.(ref) ?? foldThread(items).map((message) => {
        const restored = metadata.backgroundTasks.reduce((next, task) => applyStreamFrame(next, { type: 'task.updated', task }), message)
        return { ...restored, blocks: (restored.blocks ?? []).map((block) => {
          if (block.type !== 'tool_use' || !block.tool?.backgroundTask) return block
          const task = block.tool.backgroundTask
          if (!taskIsInFlight(task)) return block
          return { ...block, tool: { ...block.tool, backgroundTask: { ...task, status: 'unknown' as const } } }
        }),
      } }),
      addDirs: metadata.addDirs,
      runMode: metadata.runMode ?? 'code',
      liveRunId: live?.runId ?? null,
    }
  }

  async workflowAgent(harness: ProviderId, sessionId: string, runId: string, agentId: string) {
    const sessions = this.provider(harness).sessions
    if (sessions.workflowAgent === undefined) {
      throw new SessionError('invalid-request', 'This provider does not support workflow agent details')
    }
    return sessions.workflowAgent(this.ref(harness, sessionId), runId, agentId)
  }

  async recap(harness: ProviderId, sessionId: string): Promise<{ recap: string | null; turns: number }> {
    const ref = this.ref(harness, sessionId)
    await this.provider(harness).sessions.read(ref)
    const metadata = await this.options.metadata.get(ref)
    return {
      recap: metadata.recap?.text ?? null,
      turns: metadata.recap?.turns ?? 0,
    }
  }

  async motionReferences(ref: SessionRef) {
    return (await this.options.metadata.get(ref)).motionReferences ?? []
  }

  async recordMotionReferences(ref: SessionRef, text: string, cwd: string) {
    const attached = await sentMotionReferences(text, async ({ projectId, directory, element }) => {
      if (!this.resources.motion) throw new Error('Video workbench unavailable')
      const workspace = directory ? { provider: 'standalone' as const, cwd: directory } : { provider: ref.provider, sessionId: ref.id, cwd }
      try {
        await this.resources.motion.call(workspace, 'get_project', { projectId, element: element.target, expectedRevision: element.revision })
      } catch (error) {
        if (error instanceof Error && /VERSION_CONFLICT|ELEMENT_NOT_UNIQUE|PROJECT_NOT_FOUND|ENOENT/u.test(error.message)) {
          throw new SessionError('invalid-request', 'Video selection changed. Select the element again in the video workbench.')
        }
        throw error
      }
    })
    if (!attached.length) return
    const previous = await this.motionReferences(ref)
    const references = new Map(previous.map(item => [item.projectId, item]))
    for (const item of attached) references.set(item.projectId, item)
    await this.options.metadata.upsert(ref, { motionReferences: [...references.values()] })
  }

  async creativityReferences(ref: SessionRef) {
    return (await this.options.metadata.get(ref)).creativityReferences ?? []
  }

  async recordCreativityReferences(ref: SessionRef, text: string) {
    const attached = await sentCreativityReferences(text)
    if (!attached.length) return
    const previous = await this.creativityReferences(ref)
    const references = new Map(previous.map(item => [item.projectId, item]))
    for (const item of attached) references.set(item.projectId, item)
    await this.options.metadata.upsert(ref, { creativityReferences: [...references.values()] })
  }

  private async sharedBoards(ref: SessionRef, cwd: string | null) {
    const provider = ref.provider === 'pi' ? 'claude' : 'pi'
    try {
      const other = await this.provider(provider).sessions.read({ provider, id: ref.id })
      return !!other.cwd && !!cwd && await realpath(other.cwd) === await realpath(cwd)
    } catch (error) {
      if (error instanceof SessionError && error.kind === 'session-not-found') return false
      throw error
    }
  }

  async deletionPreview(harness: ProviderId, sessionId: string) {
    const ref = this.ref(harness, sessionId)
    const { cwd } = await this.provider(harness).sessions.read(ref)
    this.rejectIfLive(ref)
    const inventory = await this.resources.preview(ref, cwd, () => this.sharedBoards(ref, cwd))
    return { ...inventory, references: (await this.motionReferences(ref)).map(item => item.title),
      designReferences: (await this.creativityReferences(ref)).map(item => item.title) }
  }

  async delete(harness: ProviderId, sessionId: string, confirmation?: string): Promise<void> {
    const ref = this.ref(harness, sessionId)
    const provider = this.provider(harness)
    const { cwd } = await provider.sessions.read(ref)
    this.rejectIfLive(ref)
    await this.resources.remove(ref, cwd, () => this.sharedBoards(ref, cwd), confirmation, async () => {
      this.rejectIfLive(ref)
      await provider.sessions.delete(ref)
    })
    await this.options.metadata.delete(ref)
  }

  async rename(harness: ProviderId, sessionId: string, title: string): Promise<void> {
    const trimmed = title.trim()
    if (trimmed === '') {
      throw new SessionError('invalid-request', 'Title must be a non-empty string')
    }
    const ref = this.ref(harness, sessionId)
    await this.provider(harness).sessions.rename(ref, trimmed)
  }

  async fork(
    harness: ProviderId,
    sessionId: string,
    input: { readonly stem: string; readonly upToMessageId?: string },
  ): Promise<SessionView> {
    const stem = input.stem.trim()
    if (stem === '') {
      throw new SessionError('invalid-request', 'Fork title stem must be a non-empty string')
    }
    const upToMessageId = input.upToMessageId?.trim()
    if (input.upToMessageId !== undefined && upToMessageId === '') {
      throw new SessionError('invalid-request', 'up_to_message_id must be a non-empty string')
    }
    const ref = this.ref(harness, sessionId)
    const provider = this.provider(harness)
    const source = await provider.sessions.read(ref)
    this.rejectIfLive(ref)
    const listed = await provider.sessions.list(
      source.cwd === null || source.cwd === '' ? {} : { cwd: source.cwd },
    )
    const title = nextForkTitle(stem, listed.map((session) => sessionStem(session)))
    const runMode = harness === 'claude' ? await this.runModes.bind(ref, await this.runModes.get(ref)) : undefined
    const forked = await provider.sessions.fork(ref, {
      title,
      ...(upToMessageId === undefined ? {} : { upToMessageId }),
    })
    if (runMode) await this.runModes.bind(forked.ref, runMode)
    const [view] = await this.toViews([forked])
    if (view === undefined) {
      throw new SessionError('io-failure', 'Forked session could not be read')
    }
    return view
  }

  async setTags(
    harness: ProviderId,
    sessionId: string,
    raw: unknown,
  ): Promise<{ tags: readonly string[]; tagColors: Readonly<Record<string, number>> }> {
    const tags = normalizeSessionTags(raw)
    if (tags.length > MAX_SESSION_TAGS) {
      throw new SessionError('invalid-request', `Maximum ${MAX_SESSION_TAGS} tags per session`)
    }
    const ref = this.ref(harness, sessionId)
    const provider = this.provider(harness)
    await provider.sessions.tag(ref, tags[0] ?? null)
    const metadata = await this.options.metadata.upsert(ref, { tags })
    const colors = await this.options.metadata.tagColors(metadata.tags)
    return {
      tags: metadata.tags,
      tagColors: tagColorsFor(metadata.tags, colors),
    }
  }

  async setAddDirs(
    harness: ProviderId,
    sessionId: string,
    addDirs: readonly string[],
  ): Promise<readonly string[]> {
    const ref = this.ref(harness, sessionId)
    await this.provider(harness).sessions.read(ref)
    const normalized = await normalizeAddDirs(addDirs)
    const metadata = await this.options.metadata.upsert(ref, { addDirs: normalized })
    return metadata.addDirs
  }

  async setPinned(harness: ProviderId, sessionId: string, pinned: boolean): Promise<{
    pinned: boolean
    archived: boolean
  }> {
    return await this.setFlag(harness, sessionId, { pinned })
  }

  async setArchived(harness: ProviderId, sessionId: string, archived: boolean): Promise<{
    pinned: boolean
    archived: boolean
  }> {
    return await this.setFlag(harness, sessionId, { archived })
  }

  async recordRunCompleted(ref: SessionRef, input: RecordRunCompletedInput): Promise<void> {
    if (ref.id.trim() === '') return
    const current = await this.options.metadata.get(ref)
    await this.options.metadata.upsert(ref, {
      ...(ref.provider === 'pi' && current.runMode === null ? { runMode: 'agent' as const } : {}),
      enabledPluginIds: input.enabledPluginIds ?? [],
      lastResponseModel: {
        profileId: input.profileId,
        model: {
          id: input.modelId,
          capabilities: { context: input.context },
        },
        modelSource: 'profile',
        observedAt: Date.now(),
      },
    })
  }

  liveForSession(ref: SessionRef): LiveRunRecord | undefined {
    return this.options.liveRuns.liveForSession(ref)
  }

  private async setFlag(
    harness: ProviderId,
    sessionId: string,
    patch: { readonly pinned?: boolean; readonly archived?: boolean },
  ): Promise<{ pinned: boolean; archived: boolean }> {
    const ref = this.ref(harness, sessionId)
    await this.provider(harness).sessions.read(ref)
    if (patch.archived === true) this.rejectIfLive(ref)
    const metadata = await this.options.metadata.upsert(ref, patch)
    return metadata.flags
  }

  private rejectIfLive(ref: SessionRef): void {
    if (this.options.liveRuns.liveRunningForSession(ref) !== undefined || this.nativeRunningReader?.(ref.provider).some((run) => run.sessionId === ref.id)) {
      throw new SessionError('session-busy', 'Session has a live run')
    }
  }

  private async resolveContextUsageSpec(ref: SessionRef): Promise<ProviderRunSpec | undefined> {
    const info = await this.provider(ref.provider).sessions.read(ref)
    const cwd = info.cwd !== null && info.cwd !== '' ? info.cwd : this.options.activeCwd
    const metadata = await this.options.metadata.get(ref)
    const reference = await this.contextUsageModelReference(ref)
    if (reference === undefined) return undefined
    try {
      const resolved = await this.options.modelProfiles.resolve(reference)
      return {
        cwd,
        provider: ref.provider,
        enabledPluginIds: metadata.enabledPluginIds,
        model: ref.provider === 'pi' ? resolved.modelId : resolved.model,
        baseUrl: rewriteProviderBaseUrl(resolved.profile.baseUrl, ref.provider),
        authToken: resolved.profile.authToken,
        profileId: resolved.profile.id,
        contextWindow: contextWindowForTag(resolved.capabilities.context),
      }
    } catch {
      return undefined
    }
  }

  private async contextUsageModelReference(ref: SessionRef): Promise<string | undefined> {
    const metadata = await this.options.metadata.get(ref)
    const stored = metadata.lastResponseModel
    if (stored !== null) {
      const model = applyModelContext(stored.model.id, stored.model.capabilities.context)
      if (stored.profileId !== null && stored.profileId !== '') {
        return `${stored.profileId}:${model}`
      }
      return model
    }
    const transcript = await this.provider(ref.provider).sessions.lastAssistantModel(ref)
    if (transcript !== undefined) return transcript.modelId
    const listed = await this.options.modelProfiles.listProfiles()
    if (listed.defaultProfileId === null) return undefined
    try {
      const profile = await this.options.modelProfiles.getProfile(listed.defaultProfileId)
      if (profile.defaultModel === null || profile.defaultModel === '') return undefined
      return `${profile.id}:${profile.defaultModel}`
    } catch {
      return undefined
    }
  }

  private provider(harness: ProviderId): AgentProvider {
    return this.options.providers[harness]
  }

  private ref(harness: ProviderId, sessionId: string): SessionRef {
    if (sessionId.trim() === '') {
      throw new SessionError('invalid-request', 'session_id is required')
    }
    return { provider: harness, id: sessionId }
  }

  private async toViews(listed: readonly ProviderSessionInfo[]): Promise<SessionView[]> {
    const metadataByKey = await this.options.metadata.list(listed.map((info) => info.ref))
    const profiles = await this.options.modelProfiles.listProfiles()
    const profileByModel = uniqueProfileIdByModel(profiles.profiles)
    const views = await Promise.all(listed.map(async (info) => {
      const metadata = metadataByKey.get(sessionRefKey(info.ref))
      return await this.toView(info, metadata, profileByModel)
    }))
    const allTags = views.flatMap((view) => [...view.tags])
    const colors = await this.options.metadata.tagColors(allTags)
    return views.map((view) => ({
      ...view,
      tagColors: tagColorsFor(view.tags, colors),
    }))
  }

  private async toView(
    info: ProviderSessionInfo,
    metadata: SessionMetadataRecord | undefined,
    profileByModel: ReadonlyMap<string, string>,
  ): Promise<SessionView> {
    const flags = metadata?.flags ?? { pinned: false, archived: false }
    const tags = tagsFor(info, metadata)
    const stored = metadata?.lastResponseModel ?? null
    const transcript = stored === null
      ? await this.provider(info.ref.provider).sessions.lastAssistantModel(info.ref)
      : undefined
    const lastResponseModel = resolveListedResponseModel(stored, transcript, profileByModel)
    return {
      sessionId: info.ref.id,
      summary: info.summary,
      lastModified: info.lastModified,
      fileSize: info.fileSize,
      customTitle: info.customTitle,
      firstPrompt: info.firstPrompt,
      gitBranch: info.gitBranch,
      cwd: info.cwd,
      sessionSource: 'project',
      tag: tags[0] ?? info.tag,
      tags,
      tagColors: {},
      pinned: flags.pinned,
      archived: flags.archived,
      parentSessionId: null,
      parentMessageUuid: null,
      forkCount: 0,
      origin: null,
      schedulerJobName: null,
      lastResponseModel,
      runMode: metadata?.runMode ?? 'code',
    }
  }
}

function tagsFor(info: ProviderSessionInfo, metadata: SessionMetadataRecord | undefined): string[] {
  if (metadata !== undefined && metadata.tags.length > 0) return [...metadata.tags]
  if (info.tag !== null && info.tag !== '') return [info.tag]
  return []
}

function compareLastModified(left: SessionView, right: SessionView): number {
  return right.lastModified - left.lastModified
}

function compareSessions(left: SessionView, right: SessionView): number {
  if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
  return compareLastModified(left, right)
}

function latestActivity(sessions: readonly SessionView[]): number {
  let latest = 0
  for (const session of sessions) {
    if (session.lastModified > latest) latest = session.lastModified
  }
  return latest
}

function groupSessions(sessions: readonly SessionView[]): SessionGroupView[] {
  const byCwd = new Map<string, SessionView[]>()
  for (const session of sessions) {
    const cwd = session.cwd ?? ''
    const group = byCwd.get(cwd) ?? []
    group.push(session)
    byCwd.set(cwd, group)
  }
  const groups = [...byCwd.entries()].map(([cwd, items]) => {
    const sorted = [...items].sort(compareSessions)
    return {
      cwd,
      pinned: false as const,
      sessions: sorted.slice(0, SESSION_GROUP_PAGE_SIZE),
      hasMore: sorted.length > SESSION_GROUP_PAGE_SIZE,
      lastActivity: latestActivity(items),
    }
  })
  groups.sort((left, right) => right.lastActivity - left.lastActivity)
  return groups.map((group) => ({
    cwd: group.cwd,
    pinned: group.pinned,
    sessions: group.sessions,
    hasMore: group.hasMore,
  }))
}

async function normalizeAddDirs(paths: readonly string[]): Promise<string[]> {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of paths) {
    if (raw.trim() === '') continue
    let resolved: string
    try {
      resolved = await realpath(raw)
    } catch {
      throw new SessionError('invalid-request', `add_dirs path does not exist: ${raw}`)
    }
    let isDirectory = false
    try {
      isDirectory = (await stat(resolved)).isDirectory()
    } catch {
      // Keep false when the path cannot be stated after realpath.
    }
    if (!isDirectory) {
      throw new SessionError('invalid-request', `add_dirs path is not a directory: ${raw}`)
    }
    if (seen.has(resolved)) continue
    seen.add(resolved)
    out.push(resolved)
  }
  return out
}
