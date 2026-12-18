import { useComposerRecovery } from "./use-composer-recovery"
import { updateInteractions, type InteractionRequest, type InteractionResponse } from "./interaction-data"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { useTheme } from "next-themes"
import { CREATIVITY_PLUGIN_ID, OPENMOTION_PLUGIN_ID, COMPUTER_USE_PLUGIN_ID, DASHBOARD_PLUGIN_ID } from "@/features/settings/agent-preferences"
import { useAgentPreferences } from "@/features/settings/agent-preferences-context"
import { useSessionView } from './session-view-context'
import {
  useActiveSession,
  useChatSessionActions,
  useChatThread,
  useLiveSessions,
  useSessionList,
} from "@/features/chat-session"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { fetchSessionContextUsage } from "@/lib/api/sandbox-sessions"
import type { SlashCommand } from "@/lib/api/slash-commands"
import { createAgentThreadMessage, type AgentThreadMessage } from "./agent-message-data"
import { composeSlashMessage } from "./composer-slash-command"
import { partitionComposerUploads, readyComposerAttachments } from "./composer-attachments"
import { listModelProfiles } from "@/features/model-settings/model-profile-api"
import { useComposerAttachments } from "./use-composer-attachments"
import { connectAgentSession, type AgentSessionConnection, type AgentRunEffort } from "./run-agent-session"
import { bindTaskStop, setBackgroundTasks, updateBackgroundTask } from "./background-task-store"
import { isCompactCommandUserMessage } from "./slash-command-envelope"
import { contextUsageFromApi, emptyContextUsage, type ContextUsage } from "./context-usage"
import { applyThreadStreamFrame, mergeSnapshotMessages, type StreamFrame } from "./run-stream-reducer"
import { updatePromptSuggestion, type PromptSuggestion } from "./prompt-suggestion"
import { baseModelReference, DEFAULT_CONTEXT_WINDOW, type ContextWindow } from "./model-context"
import { designTarget, type Reference as DesignReference, type Target } from "../creativity-3d/api"
import { createMotionNavigation, createPreviewNavigation, isDesignPreview } from "./motion-tools"
import type { MotionDraft } from "../workspace/workspace-motion-context"
import { appendDesignDraft as addDesign, appendMotionDraft } from "./message-select-action"
import { createLiveWhiteboardNavigation, type WhiteboardNavigation } from "./live-whiteboard-navigation"
import { restoreUiActionMessage } from "./ui-action"

const AWAITING_NATIVE_EFFORT_LEVELS: readonly AgentRunEffort[] = []

export function useAgentMessage({ onDesignPreview, onMotionPreview, onWhiteboardToolActivity }: { onDesignPreview?: (target: Target) => void; onMotionPreview?: (projectId: string, sessionId: string) => void; onWhiteboardToolActivity?: (activity: WhiteboardNavigation & { sessionId: string | null; cwd: string }) => void } = {}) {
  const { t } = useTranslation()
  const { resolvedTheme } = useTheme()
  const { preserveViewForSession, setView, details: { start: startDetails } } = useSessionView()
  const { runHarnessId } = useHarness()
  const { queueBehavior, inputSuggestions, enabledPluginIds, setEnabledPluginIds: storeEnabledPluginIds, setLastModelReference } = useAgentPreferences()
  const { threadMessages, messagesStatus, transcriptEpoch } = useChatThread()
  const { runCwd, runSessionId, runMode } = useActiveSession()
  const { bindRunSession, setRunModePending } = useChatSessionActions()
  const { refresh } = useSessionList()
  const { beginLiveSession, endLiveSession } = useLiveSessions()
  const composerAttachments = useComposerAttachments(runCwd, runHarnessId, runSessionId)
  const { attachments, clear: clearAttachments } = composerAttachments
  const [interactions, setInteractions] = React.useState<InteractionRequest[]>([])
  const [draft, setDraft] = React.useState("")
  const [suggestion, setSuggestion] = React.useState<PromptSuggestion | null>(null)
  const [slashCommand, setSlashCommand] = React.useState<SlashCommand | null>(null)
  const { queue: queueDraft, received, failed: restoreFailed } = useComposerRecovery(draft, setDraft, slashCommand, setSlashCommand, composerAttachments, runHarnessId)
  const [modelReference, setModelReference] = React.useState<string | null>(null)
  const [imageInputModels, setImageInputModels] = React.useState<ReadonlySet<string>>(() => new Set())
  const [effort, setEffort] = React.useState<AgentRunEffort>("medium")
  const [effortLevels, setEffortLevels] = React.useState<readonly AgentRunEffort[] | undefined>(undefined)
  const [contextWindow, setContextWindow] = React.useState<ContextWindow>(DEFAULT_CONTEXT_WINDOW)
  const [configurationPending, setConfigurationPending] = React.useState(false)
  const [configuredSessionKey, setConfiguredSessionKey] = React.useState<string | null>(null)
  const [configurationReady, setConfigurationReady] = React.useState(false)
  const sessionKey = runSessionId ? `${runHarnessId}:${runSessionId}` : null
  const sessionReady = !sessionKey || (configurationReady && configuredSessionKey === sessionKey)
  const selectedPluginIds = sessionKey && configuredSessionKey !== sessionKey ? [] : enabledPluginIds
  const [messages, setMessages] = React.useState<AgentThreadMessage[]>([])
  const [connectionError, setConnectionError] = React.useState<string | null>(null)
  const [isConnected, setConnected] = React.useState(false)
  const [activeRunId, setActiveRunId] = React.useState<string | null>(null)
  const [contextUsage, setContextUsage] = React.useState<ContextUsage>(emptyContextUsage)
  const connectionRef = React.useRef<AgentSessionConnection | null>(null)
  const connectionHarnessRef = React.useRef(runHarnessId)
  const generationRef = React.useRef(0)
  const submitChainRef = React.useRef(Promise.resolve())
  const pendingIdsRef = React.useRef(new Set<string>())
  const seedTitleRef = React.useRef<string | null>(null)
  const unbindStopRef = React.useRef<(() => void) | undefined>(undefined)
  const contextRequestRef = React.useRef(0)
  const hasSnapshotRef = React.useRef(false)
  const nativeConfigRef = React.useRef<string | undefined>(undefined)
  const latestConfigRef = React.useRef<StreamFrame["config"]>(undefined)
  const designNavigation = React.useRef(createPreviewNavigation(isDesignPreview, designTarget))
  const motionNavigation = React.useRef(createMotionNavigation())
  const whiteboardNavigation = React.useRef(createLiveWhiteboardNavigation())
  const configurationRequestRef = React.useRef<string | undefined>(undefined)
  const configurationPromiseRef = React.useRef<Promise<void> | undefined>(undefined)
  const readySessionRef = React.useRef<string | null>(null)

  const refreshContext = React.useCallback((sessionId: string) => {
    if (!runHarnessId) return
    const request = ++contextRequestRef.current
    void fetchSessionContextUsage(runHarnessId, sessionId).then((value) => {
      if (request === contextRequestRef.current) setContextUsage(contextUsageFromApi(value))
    }).catch(() => undefined)
  }, [runHarnessId])

  // Socket handlers retain a live view of React callbacks without reconnecting on each render.
  const receiveRef = React.useRef<(frame: StreamFrame) => void>(() => undefined)
  receiveRef.current = (frame) => {
    if (frame.type === 'terminal.focus') { setView('terminal'); return }
    setInteractions((current) => updateInteractions(current, frame))
    const id = frame.sessionId ?? connectionRef.current?.sessionId
    const design = designNavigation.current(frame, id)
    if (design && design.mode !== "desktop" && id) onDesignPreview?.({ ...design, sessionId: id })
    const project = motionNavigation.current(frame, id)
    if (project && id) onMotionPreview?.(project, id)
    const whiteboardCwd = frame.config?.cwd ?? latestConfigRef.current?.cwd ?? runCwd
    const whiteboardActivity = whiteboardNavigation.current.receive(frame, whiteboardCwd, id)
    if (whiteboardActivity && id) onWhiteboardToolActivity?.({ ...whiteboardActivity, sessionId: id, cwd: whiteboardCwd })
    if (id && ["suggestion.prompts", "session.snapshot", "run.started", "session.rebound"].includes(frame.type ?? "")) {
      setSuggestion((current) => updatePromptSuggestion(current, `${runHarnessId}:${id}`, frame))
    }
    if (frame.type === "suggestion.prompts") return
    if (frame.type === 'session.rebound') return
    if (id && (frame.config || frame.type === "session.snapshot")) {
      readySessionRef.current = `${runHarnessId}:${id}`
      setConfiguredSessionKey(readySessionRef.current)
      setConfigurationReady(true)
      if (!frame.config && !configurationRequestRef.current) {
        latestConfigRef.current = undefined
        storeEnabledPluginIds([])
      }
    }
    if (frame.config) {
      const config = frame.config
      latestConfigRef.current = config
      const acknowledged = Boolean(frame.requestId && frame.requestId === configurationRequestRef.current)
      if (acknowledged) { configurationRequestRef.current = undefined; setConfigurationPending(false) }
      // Keep the latest choice visible while older native confirmations arrive.
      const selection = JSON.stringify([id, config.profileId, config.model, config.effort, config.effortLevels, config.contextWindow, config.enabledPluginIds])
      if (!configurationRequestRef.current && (acknowledged || selection !== nativeConfigRef.current)) {
        nativeConfigRef.current = selection
        if (config.profileId) setModelReference(baseModelReference(`${config.profileId}:${config.model}`))
        if (config.effort !== undefined) setEffort(config.effort)
        setEffortLevels(config.effortLevels)
        setContextWindow(config.contextWindow)
        storeEnabledPluginIds(config.enabledPluginIds)
      }
      contextRequestRef.current++
      setContextUsage(config.context)
      if (id && ((config.cwd && config.cwd !== runCwd) || (config.runMode && config.runMode !== runMode))) bindRunSession(id, { cwd: config.cwd, ...(config.runMode ? { runMode: config.runMode } : {}) })
    }
    if (frame.type === 'session.config') return
    const key = `${runHarnessId}:${id}`
    if (frame.type === "session.snapshot") {
      hasSnapshotRef.current = true
      setMessages((current) => {
        const snapshot = mergeSnapshotMessages(current, frame.messages ?? [])
        if (snapshot === current || pendingIdsRef.current.size === 0) return snapshot
        const ids = new Set(snapshot.flatMap((message) => [message.id, message.renderId ?? message.id]))
        return [...snapshot, ...current.filter((message) => !ids.has(message.id) &&
          (pendingIdsRef.current.has(message.id) || pendingIdsRef.current.has(message.id.replace(/:user$/, ""))))]
      })
      setActiveRunId(frame.activeRunId ?? null)
      setBackgroundTasks(key, frame.tasks ?? [])
      if (id) {
        if (frame.activeRunId) beginLiveSession(id)
        else endLiveSession(id)
      }
      return
    }
    if (frame.tasks) setBackgroundTasks(key, frame.tasks)
    if (frame.task) updateBackgroundTask(key, frame.task)
    if (frame.type === "run.started" && frame.runId) {
      const runId = frame.runId
      received(runId)
      // The terminal owns native transcript IDs. Once it has accepted this
      // command, snapshots replace its optimistic bubbles without duplicates.
      if (frame.driver === "terminal") pendingIdsRef.current.delete(runId)
      setActiveRunId(runId)
      if (id) beginLiveSession(id)
      setMessages((current) => applyThreadStreamFrame(current, runId, frame))
      return
    }
    if (frame.type === "session.state" || frame.type === "error") return
    setMessages((current) => applyThreadStreamFrame(current, frame.runId ?? "", frame))
    if (["run.completed", "run.failed", "run.aborted"].includes(frame.type ?? "")) {
      if (frame.runId && frame.type !== "run.completed") restoreFailed(frame.runId)
      if (frame.runId) pendingIdsRef.current.delete(frame.runId)
      setActiveRunId((current) => current === frame.runId ? null : current)
      if (id) { endLiveSession(id); refreshContext(id) }
      refresh()
    }
  }

  const bindRef = React.useRef(bindRunSession)
  bindRef.current = bindRunSession
  const ensureConnection = React.useCallback(() => {
    if (!runHarnessId) throw new Error("Choose an agent harness")
    if (connectionRef.current) return connectionRef.current
    const generation = generationRef.current
    const connection = connectAgentSession({ harness: runHarnessId, ...(runSessionId ? { sessionId: runSessionId } : {}) }, {
      onFrame: (frame) => { if (generation === generationRef.current) receiveRef.current(frame) },
      onConnection: (connected) => { if (generation === generationRef.current) {
        setConnected(connected)
        if (connected) setConnectionError(null)
        else { readySessionRef.current = null; setConfigurationReady(false) }
      } },
      onError: (message) => { if (generation === generationRef.current) setConnectionError(message) },
      onSession: (id) => {
        if (generation !== generationRef.current) return
        bindRef.current(id, seedTitleRef.current ? { firstPrompt: seedTitleRef.current } : undefined)
        unbindStopRef.current?.()
        unbindStopRef.current = bindTaskStop(`${runHarnessId}:${id}`, connection.stopTask)
      },
      onRebind: (previous, next) => {
        if (generation !== generationRef.current) return
        preserveViewForSession(next)
        bindRef.current(next, { previousSessionId: previous })
        endLiveSession(previous)
        seedTitleRef.current = null
        hasSnapshotRef.current = true
        setMessages((current) => current.filter((message) => pendingIdsRef.current.has(message.id) || pendingIdsRef.current.has(message.id.replace(/:user$/, ''))))
        setInteractions([])
        motionNavigation.current = createMotionNavigation()
        designNavigation.current = createPreviewNavigation(isDesignPreview, designTarget)
        whiteboardNavigation.current.reset()
        setSuggestion(null)
        setContextUsage(emptyContextUsage())
      },
    })
    connectionRef.current = connection
    connectionHarnessRef.current = runHarnessId
    if (runSessionId) unbindStopRef.current = bindTaskStop(`${runHarnessId}:${runSessionId}`, connection.stopTask)
    return connection
  }, [runHarnessId, runSessionId, preserveViewForSession, endLiveSession])

  const resetConnection = React.useCallback(() => {
    generationRef.current++
    contextRequestRef.current++
    connectionRef.current?.disconnect()
    connectionRef.current = null
    unbindStopRef.current?.()
    pendingIdsRef.current.clear()
    hasSnapshotRef.current = false
    nativeConfigRef.current = undefined
    latestConfigRef.current = undefined
    motionNavigation.current = createMotionNavigation()
    designNavigation.current = createPreviewNavigation(isDesignPreview, designTarget)
    whiteboardNavigation.current.reset()
    configurationRequestRef.current = undefined
    configurationPromiseRef.current = undefined
    readySessionRef.current = null
    setConfiguredSessionKey(null)
    setConfigurationReady(false)
    setConfigurationPending(false)
    setEffortLevels(undefined)
    setEffort("medium")
    setContextWindow(DEFAULT_CONTEXT_WINDOW)
    setConnected(false)
    setInteractions([])
    setActiveRunId(null)
    setSuggestion(null)
  }, [])

  React.useEffect(() => {
    if (!runSessionId) setContextWindow(DEFAULT_CONTEXT_WINDOW)
  }, [runHarnessId, runSessionId])

  React.useEffect(() => {
    const connection = connectionRef.current
    if (connection && (connectionHarnessRef.current !== runHarnessId ||
      (connection.sessionId ?? null) !== runSessionId)) {
      resetConnection()
      setMessages([])
      setContextUsage(emptyContextUsage())
    }
    // TUI-created sessions already have a server stream, even before their
    // first transcript is saved or an HTTP history load has completed.
    if (runSessionId && runHarnessId && messagesStatus !== "loading") {
      ensureConnection()
      refreshContext(runSessionId)
    }
  }, [runSessionId, runHarnessId, messagesStatus, transcriptEpoch, ensureConnection, resetConnection, refreshContext])

  React.useEffect(() => {
    if (!hasSnapshotRef.current && pendingIdsRef.current.size === 0) setMessages(messagesStatus === "loading" ? [] : threadMessages)
  }, [threadMessages, messagesStatus, transcriptEpoch])

  React.useEffect(() => () => {
    generationRef.current++
    connectionRef.current?.disconnect()
    connectionRef.current = null
    unbindStopRef.current?.()
  }, [])

  React.useEffect(() => {
    const controller = new AbortController()
    void listModelProfiles(controller.signal).then((collection) => {
      const ids = new Set<string>()
      for (const profile of collection.profiles) {
        for (const modelId of profile.modelCapabilities.imageUnderstanding) ids.add(`${profile.id}:${modelId}`)
      }
      setImageInputModels(ids)
    }).catch(() => undefined)
    return () => controller.abort()
  }, [])

  // A queued turn must use the configuration acknowledged after the current reply.
  const dispatchSelection = React.useCallback(async (connection: AgentSessionConnection, generation: number) => {
    await configurationPromiseRef.current
    if (!modelReference || generation !== generationRef.current || (connection.sessionId && readySessionRef.current !== `${runHarnessId}:${connection.sessionId}`)) {
      throw new Error(t("agentMessage.visualActionUnavailable"))
    }
    const native = latestConfigRef.current
    return {
      model: native?.profileId ? baseModelReference(`${native.profileId}:${native.model}`) : modelReference,
      effort: native?.effort ?? effort,
      contextWindow: native?.contextWindow ?? contextWindow,
      enabledPluginIds: native?.enabledPluginIds ?? (connection.sessionId ? [] : enabledPluginIds),
    }
  }, [runHarnessId, modelReference, effort, contextWindow, enabledPluginIds, t])

  const stop = React.useCallback(() => {
    const id = connectionRef.current?.abort()
    if (!id) return
    setMessages((current) => current.map((item) =>
      item.status === "streaming" && (item.id === id || item.renderId === id)
        ? { ...item, stopping: true } : item))
  }, [])

  const submit = React.useCallback(() => {
    const uploaded = readyComposerAttachments(attachments)
    const acceptsImages = modelReference !== null && imageInputModels.has(modelReference)
    const partitioned = uploaded ? partitionComposerUploads(uploaded, acceptsImages) : null
    const files = partitioned?.files ?? null
    const imagePaths = partitioned?.imagePaths ?? []
    const content = (slashCommand ? composeSlashMessage(slashCommand.name, draft) : draft).trim()
    if (!sessionReady || configurationRequestRef.current || interactions.length || !uploaded || (!content && !uploaded.length) || !modelReference || !runHarnessId || !runCwd.trim()) return
    const connection = ensureConnection()
    const queued = Boolean(activeRunId || pendingIdsRef.current.size)
    const assistant = createAgentThreadMessage("assistant", "", queued ? "queued" : "streaming")
    if (queued) assistant.queueBehavior = queueBehavior
    const user = { ...createAgentThreadMessage("user", content), id: `${assistant.id}:user`,
      ...(uploaded.length ? { attachments: uploaded } : {}),
      ...(!uploaded.length && isCompactCommandUserMessage(content) ? { compact: { phase: "queued" as const } } : {}) }
    if (runHarnessId === "claude") setRunModePending(true)
    pendingIdsRef.current.add(assistant.id)
    seedTitleRef.current = content || uploaded.map((file) => file.name).join(", ")
    setLastModelReference(modelReference)
    queueDraft(assistant.id, content, uploaded)
    setDraft(""); setSlashCommand(null); clearAttachments()
    setSuggestion(null)
    setMessages((current) => [...current, user, assistant])
    if (!connection.sessionId) startDetails()
    const generation = generationRef.current
    // Queue only model turns. Detached tasks have their own lifecycle and stop action.
    const failed = (error: unknown) => {
      if (generation !== generationRef.current) return
      restoreFailed(assistant.id)
      pendingIdsRef.current.delete(assistant.id)
      if (pendingIdsRef.current.size === 0) setRunModePending(false)
      setMessages((current) => applyThreadStreamFrame(current, assistant.id, {
        type: "run.failed", message: error instanceof Error ? error.message : t("agentMessage.sendFailed"),
      }))
    }
    submitChainRef.current = submitChainRef.current.catch(() => undefined).then(async () => {
      if (generation !== generationRef.current) return
      if (queued && queueBehavior !== "follow-up") {
        if (queueBehavior === "steer") await connection.waitForTools()
        if (generation === generationRef.current) stop()
      }
      await connection.waitForIdle()
      if (generation !== generationRef.current) return
      const selection = await dispatchSelection(connection, generation)
      void connection.start({ text: content, attachments: files ?? [], ...(imagePaths.length ? { imagePaths } : {}), harness: runHarnessId,
        ...(runHarnessId === "claude" ? { runMode } : {}),
        cwd: runCwd.trim(), ...selection, promptSuggestions: inputSuggestions,
        theme: resolvedTheme === "dark" ? "dark" : "light" }, assistant.id).catch(failed)
    }).catch(failed)
  }, [queueDraft, restoreFailed, activeRunId, stop, sessionReady, dispatchSelection, interactions.length, attachments, imageInputModels, slashCommand, draft, modelReference, runHarnessId, runCwd, ensureConnection, startDetails, setLastModelReference, clearAttachments, queueBehavior, inputSuggestions, resolvedTheme, runMode, setRunModePending, t])

  const respondPermission = React.useCallback((response: InteractionResponse) => {
    const connection = connectionRef.current
    return connection ? connection.respondPermission(response) : Promise.reject(new Error("Connection unavailable"))
  }, [])
  const synchronizeSelection = React.useCallback((model: string | null, nextEffort: AgentRunEffort, nextWindow: ContextWindow, nextPluginIds = enabledPluginIds) => {
    if (!sessionReady || !model || !runHarnessId || !runSessionId || configurationRequestRef.current) return
    const connection = ensureConnection()
    const requestId = crypto.randomUUID(), generation = generationRef.current
    configurationRequestRef.current = requestId
    setConfigurationPending(true)
    setConnectionError(null)
    const configured = connection.configure({ model, cwd: runCwd, effort: nextEffort, contextWindow: nextWindow, promptSuggestions: inputSuggestions, enabledPluginIds: nextPluginIds }, requestId).catch((error: unknown) => {
      if (generation !== generationRef.current || configurationRequestRef.current !== requestId) return
      configurationRequestRef.current = undefined
      setConfigurationPending(false)
      const native = latestConfigRef.current
      if (native?.profileId) setModelReference(baseModelReference(`${native.profileId}:${native.model}`))
      if (native?.effort !== undefined) setEffort(native.effort)
      setEffortLevels(native?.effortLevels)
      setContextWindow(native?.contextWindow ?? DEFAULT_CONTEXT_WINDOW)
      if (native) storeEnabledPluginIds(native.enabledPluginIds)
      setConnectionError(error instanceof Error ? error.message : String(error))
    })
    configurationPromiseRef.current = configured
    void configured.finally(() => { if (configurationPromiseRef.current === configured) configurationPromiseRef.current = undefined })
  }, [sessionReady, runHarnessId, runSessionId, runCwd, inputSuggestions, enabledPluginIds, ensureConnection, storeEnabledPluginIds])
  const changePluginEnabled = React.useCallback((pluginId: string, next: boolean) => {
    if (!sessionReady || configurationRequestRef.current) return
    const nextPluginIds = next ? [...new Set([...enabledPluginIds, pluginId])] : enabledPluginIds.filter((id) => id !== pluginId)
    if (!runSessionId) { storeEnabledPluginIds(nextPluginIds); return }
    if (!modelReference || !runHarnessId) {
      setConnectionError(t("agentMessage.dashboardPluginUnavailable"))
      return
    }
    synchronizeSelection(modelReference, effort, contextWindow, nextPluginIds)
  }, [sessionReady, enabledPluginIds, storeEnabledPluginIds, modelReference, runHarnessId, runSessionId, synchronizeSelection, effort, contextWindow, t])
  const changeDashboardEnabled = React.useCallback((next: boolean) => changePluginEnabled(DASHBOARD_PLUGIN_ID, next), [changePluginEnabled])
  const changeCreativityEnabled = React.useCallback((next: boolean) => changePluginEnabled(CREATIVITY_PLUGIN_ID, next), [changePluginEnabled])
  const changeMotionEnabled = React.useCallback((next: boolean) => changePluginEnabled(OPENMOTION_PLUGIN_ID, next), [changePluginEnabled])
  const changeComputerUseEnabled = React.useCallback((next: boolean) => changePluginEnabled(COMPUTER_USE_PLUGIN_ID, next), [changePluginEnabled])
  const changeModelReference = React.useCallback((model: string | null, source?: "user", nextEffort = effort) => {
    const reference = model === null ? null : baseModelReference(model)
    setModelReference(reference)
    if (source === "user") {
      setEffortLevels(undefined)
      setEffort(nextEffort)
      synchronizeSelection(reference, nextEffort, contextWindow)
    }
  }, [effort, contextWindow, synchronizeSelection])
  const changeEffort = React.useCallback((next: AgentRunEffort) => {
    setEffort(next)
    synchronizeSelection(modelReference, next, contextWindow)
  }, [modelReference, contextWindow, synchronizeSelection])
  const changeContextWindow = React.useCallback((next: ContextWindow) => {
    setContextWindow(next)
    synchronizeSelection(modelReference, effort, next)
  }, [modelReference, effort, synchronizeSelection])
  const sendFollowUp = React.useCallback((text: string) => {
    const content = text.trim()
    if (!sessionReady || configurationRequestRef.current || !content || !modelReference || !runHarnessId || !runCwd.trim()) {
      return Promise.reject(new Error(t("agentMessage.visualActionUnavailable")))
    }
    const connection = ensureConnection()
    const queued = Boolean(activeRunId || pendingIdsRef.current.size)
    const assistant = createAgentThreadMessage("assistant", "", queued ? "queued" : "streaming")
    const user = restoreUiActionMessage({ ...createAgentThreadMessage("user", content), id: `${assistant.id}:user` })
    if (runHarnessId === "claude") setRunModePending(true)
    pendingIdsRef.current.add(assistant.id)
    setMessages((current) => [...current, user, assistant])
    const generation = generationRef.current
    const failed = (error: unknown) => {
      if (generation !== generationRef.current) return
      pendingIdsRef.current.delete(assistant.id)
      if (pendingIdsRef.current.size === 0) setRunModePending(false)
      setMessages((current) => applyThreadStreamFrame(current, assistant.id, {
        type: "run.failed", message: error instanceof Error ? error.message : t("agentMessage.sendFailed"),
      }))
    }
    // Keep the shared queue limited to dispatch. Waiting for the model inside it
    // would prevent a normal Send from steering or interrupting this action's run.
    return new Promise<void>((resolve, reject) => {
      const rejectAction = (error: unknown) => { failed(error); reject(error) }
      submitChainRef.current = submitChainRef.current.catch(() => undefined).then(async () => {
        if (generation !== generationRef.current) throw new Error(t("agentMessage.visualActionUnavailable"))
        await connection.waitForIdle()
        if (generation !== generationRef.current) throw new Error(t("agentMessage.visualActionUnavailable"))
        const selection = await dispatchSelection(connection, generation)
        void connection.start({
          text: content, harness: runHarnessId,
          ...(runHarnessId === "claude" ? { runMode } : {}),
          cwd: runCwd.trim(), ...selection, promptSuggestions: inputSuggestions,
          theme: resolvedTheme === "dark" ? "dark" : "light",
        }, assistant.id).then(resolve, rejectAction)
      }).catch(rejectAction)
    })
  }, [activeRunId, sessionReady, dispatchSelection, modelReference, runHarnessId, runCwd, ensureConnection, inputSuggestions, resolvedTheme, runMode, setRunModePending, t])
  const dismissPromptSuggestion = React.useCallback(() => setSuggestion((current) =>
    current && !current.dismissed ? { ...current, dismissed: true } : current), [])
  const updateDraft = React.useCallback((value: string) => {
    setDraft(value)
    dismissPromptSuggestion()
  }, [dismissPromptSuggestion])
  const appendDesignDraft = React.useCallback((item: string | DesignReference) => {
    setDraft(current => addDesign(current, item))
  }, [])
  const appendDraft = React.useCallback((item: MotionDraft) => {
    setDraft(current => appendMotionDraft(current, item))
    dismissPromptSuggestion()
  }, [dismissPromptSuggestion])
  const isStreaming = activeRunId !== null || messages.some((message) => message.status === "streaming")
  return {
    interactions, respondPermission, composerAttachments, draft, appendDraft, messages, contextUsage, modelReference, effort,
    // Existing sessions wait for their native configuration instead of changing
    // the TUI based on the profile catalog while reconnecting.
    effortLevels: runSessionId ? effortLevels ?? AWAITING_NATIVE_EFFORT_LEVELS : effortLevels,
    contextWindow, configurationPending, isConnected, connectionError,
    isStreaming,
    promptSuggestion: inputSuggestions && isConnected && !isStreaming && suggestion?.scope === `${runHarnessId}:${runSessionId}` && !suggestion.dismissed ? suggestion.text : undefined,
    dismissPromptSuggestion,
    canSubmit: Boolean(sessionReady && !configurationPending && !interactions.length && (draft.trim() || slashCommand || attachments.length) && readyComposerAttachments(attachments) !== null && modelReference && runHarnessId && runCwd.trim()),
    modelReady: Boolean(modelReference && runHarnessId), slashCommand, setDraft: updateDraft, setSlashCommand,
    setModelReference: changeModelReference, setEffort: changeEffort, setContextWindow: changeContextWindow,
    enabledPluginIds: selectedPluginIds, dashboardEnabled: selectedPluginIds.includes(DASHBOARD_PLUGIN_ID), setDashboardEnabled: changeDashboardEnabled,
    creativityEnabled: selectedPluginIds.includes(CREATIVITY_PLUGIN_ID), setCreativityEnabled: changeCreativityEnabled, appendDesignDraft,
    motionEnabled: selectedPluginIds.includes(OPENMOTION_PLUGIN_ID), setMotionEnabled: changeMotionEnabled,
    computerUseEnabled: selectedPluginIds.includes(COMPUTER_USE_PLUGIN_ID), setComputerUseEnabled: changeComputerUseEnabled, sendFollowUp, submit, stop,
  }
}
