"use client"

import * as React from "react"

import type { AgentThreadMessage } from "@/features/agent-message/agent-message-data"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { useSessionProjects } from "@/features/sidebar/content/use-session-projects"
import { forgetMotion } from "@/features/workspace/motion/resume"
import {
  forkSession,
  listSessionThread,
  type SessionInfo,
  type SessionRunMode,
} from "@/lib/api/sandbox-sessions"

import { DeleteSessionDialog } from "./delete-session-dialog"
import { threadMessagesFromApi } from "./session-thread-messages"
import {
  LiveSessionContext,
  LiveSessionStatusContext,
  type LiveSessionContextValue,
  type LiveSessionStatusContextValue,
} from "./live-session-context"

type ForkFromInput = {
  message: AgentThreadMessage
  messages: AgentThreadMessage[]
  stem: string
}

type SessionProjectsValue = ReturnType<typeof useSessionProjects>
type LiveSessionProjectKey =
  | "runningSessions"
  | "runningSessionIds"
  | "warmSessionIds"

type MessagesStatus = "idle" | "loading" | "ready" | "error"

// The session state is published through four contexts so that a change in
// one area does not re-render the others: the sidebar list only re-renders on
// list changes, streaming thread updates stay inside the chat page, and the
// actions never change identity, so `AppSidebar` and the tool cards that only
// need a callback never re-render because of session state at all.
export type SessionListValue = Omit<
  SessionProjectsValue,
  LiveSessionProjectKey | "remove"
> & { remove: (session: SessionInfo) => void }

export type ActiveSessionValue = {
  /** Stable while a draft acquires its first session ID. */
  conversationKey: number
  runMode: SessionRunMode
  runModeLocked: boolean
  activeSession: SessionInfo | null
  runCwd: string
  runSessionId: string | null
  highlightedSessionId: string | null
  canFork: boolean
  forking: boolean
  forkError: string | null
}

export type ChatThreadValue = {
  threadMessages: AgentThreadMessage[]
  messagesStatus: MessagesStatus
  transcriptEpoch: number
}

export type ChatSessionActions = {
  openSession: (session: SessionInfo) => void
  closeSession: () => void
  startNewChat: (cwd?: string) => void
  setDraftRunMode: (mode: SessionRunMode) => void
  setRunModePending: (pending: boolean) => void
  setDraftCwd: (cwd: string) => void
  forkFrom: (input: ForkFromInput) => Promise<void>
  bindRunSession: (sessionId: string, seed?: { firstPrompt?: string; cwd?: string; previousSessionId?: string; runMode?: SessionRunMode }) => void
  reloadThread: () => Promise<AgentThreadMessage[]>
}

const SessionListContext = React.createContext<SessionListValue | null>(null)
const ActiveSessionContext = React.createContext<ActiveSessionValue | null>(
  null
)
const ChatThreadContext = React.createContext<ChatThreadValue | null>(null)
const ChatSessionActionsContext =
  React.createContext<ChatSessionActions | null>(null)

// Actions read the latest state through this ref instead of closing over it,
// which is what keeps their identity stable across renders.
type LatestSessionState = {
  runMode: SessionRunMode
  activeCwd: string
  activeSession: SessionInfo | null
  groups: SessionProjectsValue["groups"]
  messagesStatus: MessagesStatus
  runCwd: string
  runHarnessId: ReturnType<typeof useHarness>["runHarnessId"]
  runSessionId: string | null
}

function liveSessionStub(sessionId: string, cwd: string, runMode: SessionRunMode): SessionInfo {
  return {
    sessionId,
    summary: "",
    lastModified: Date.now(),
    customTitle: null,
    firstPrompt: null,
    cwd: cwd === "" ? null : cwd,
    tag: null,
    tags: [],
    tagColors: {},
    pinned: false,
    archived: false,
    runMode,
  }
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

export function ChatSessionProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const { runHarnessId } = useHarness()
  const {
    groups,
    activeCwd,
    status,
    error,
    refreshing,
    refresh,
    loadMore,
    setPinned,
    archive,
    setTags,
    rename,
    remove: removeProject,
    prependSession,
    runningSessions,
    runningSessionIds: polledRunningSessionIds,
    warmSessionIds,
  } = useSessionProjects(runHarnessId)
  const [localLiveSessionIds, setLocalLiveSessionIds] = React.useState<
    ReadonlySet<string>
  >(() => new Set())
  const [activeSession, setActiveSession] =
    React.useState<SessionInfo | null>(null)
  const [threadMessages, setThreadMessages] = React.useState<
    AgentThreadMessage[]
  >([])
  const [messagesStatus, setMessagesStatus] = React.useState<
    "idle" | "loading" | "ready" | "error"
  >("idle")
  const [transcriptEpoch, setTranscriptEpoch] = React.useState(0)
  const [draftRunMode, setDraftRunModeState] = React.useState<SessionRunMode>("agent")
  const [modePending, setModePendingState] = React.useState(false)
  const modePendingRef = React.useRef(false)
  const runMode = activeSession?.runMode ?? draftRunMode
  const setRunModePending = React.useCallback((pending: boolean) => {
    modePendingRef.current = pending
    setModePendingState(pending)
  }, [])
  const [runCwd, setRunCwd] = React.useState("")
  const [runSessionId, setRunSessionId] = React.useState<string | null>(null)
  const [conversationKey, changeConversation] = React.useReducer((key: number) => key + 1, 0)
  const [forking, setForking] = React.useState(false)
  const [forkError, setForkError] = React.useState<string | null>(null)
  const skipTranscriptLoadRef = React.useRef(false)
  const viewedSessionIdRef = React.useRef<string | null>(null)
  const forkingRef = React.useRef(false)
  const latest = React.useRef<LatestSessionState>({
    activeCwd,
    runMode,
    activeSession,
    groups,
    messagesStatus,
    runCwd,
    runHarnessId,
    runSessionId,
  })

  React.useLayoutEffect(() => {
    latest.current = {
      activeCwd,
      runMode,
      activeSession,
      groups,
      messagesStatus,
      runCwd,
      runHarnessId,
      runSessionId,
    }
  })

  const bumpTranscript = React.useCallback(() => {
    setTranscriptEpoch((current) => current + 1)
  }, [])

  const closeSession = React.useCallback(() => {
    changeConversation()
    skipTranscriptLoadRef.current = false
    viewedSessionIdRef.current = null
    setDraftRunModeState("agent")
    setRunModePending(false)
    setActiveSession(null)
    setThreadMessages([])
    setMessagesStatus("idle")
    setRunSessionId(null)
    setRunCwd(latest.current.activeCwd)
    setForkError(null)
    bumpTranscript()
  }, [bumpTranscript, setRunModePending])

  const startNewChat = React.useCallback(
    (cwd?: string) => {
      changeConversation()
      skipTranscriptLoadRef.current = false
      viewedSessionIdRef.current = null
      setDraftRunModeState("agent")
      setRunModePending(false)
      setActiveSession(null)
      setThreadMessages([])
      setMessagesStatus("idle")
      setRunSessionId(null)
      setRunCwd(cwd?.trim() || latest.current.activeCwd)
      setForkError(null)
      bumpTranscript()
    },
    [bumpTranscript, setRunModePending]
  )

  const setDraftRunMode = React.useCallback((mode: SessionRunMode) => {
    const state = latest.current
    if (state.runHarnessId !== "claude" || state.activeSession || state.runSessionId || modePendingRef.current) return
    setDraftRunModeState(mode)
  }, [])

  const setDraftCwd = React.useCallback((cwd: string) => {
    const state = latest.current
    if (state.activeSession || state.runSessionId || state.messagesStatus !== "idle") return
    const path = cwd.trim()
    if (path) setRunCwd(path)
  }, [])

  React.useEffect(() => {
    changeConversation()
    skipTranscriptLoadRef.current = false
    viewedSessionIdRef.current = null
    setDraftRunModeState("agent")
    setRunModePending(false)
    setActiveSession(null)
    setThreadMessages([])
    setMessagesStatus("idle")
    setRunSessionId(null)
    setDeleting(undefined)
    setRunCwd("")
    setForking(false)
    setForkError(null)
    forkingRef.current = false
    bumpTranscript()
  }, [bumpTranscript, runHarnessId, setRunModePending])

  React.useEffect(() => {
    if (activeSession || runSessionId) {
      return
    }
    if (runCwd === "" && activeCwd) {
      setRunCwd(activeCwd)
    }
  }, [activeCwd, activeSession, runCwd, runSessionId])

  React.useEffect(() => {
    if (!activeSession) {
      return
    }

    const next = groups
      .flatMap((group) => group.sessions)
      .find((session) => session.sessionId === activeSession.sessionId)

    if (!next) {
      return
    }

    if (
      next.customTitle !== activeSession.customTitle ||
      next.summary !== activeSession.summary ||
      next.firstPrompt !== activeSession.firstPrompt ||
      next.pinned !== activeSession.pinned ||
      next.cwd !== activeSession.cwd ||
      next.runMode !== activeSession.runMode ||
      next.lastModified !== activeSession.lastModified
    ) {
      setActiveSession(next)
    }
  }, [activeSession, groups])

  React.useEffect(() => {
    if (!activeSession || !runHarnessId) {
      return
    }

    if (skipTranscriptLoadRef.current) {
      skipTranscriptLoadRef.current = false
      return
    }

    const sessionId = activeSession.sessionId
    const controller = new AbortController()
    // openSession already cleared the thread and set "loading"; only write
    // when something else selected the session, so no extra render happens
    // between the click and the transcript response.
    setThreadMessages((current) => (current.length === 0 ? current : []))
    setMessagesStatus((current) => (current === "loading" ? current : "loading"))

    void listSessionThread(
      runHarnessId,
      activeSession.sessionId,
      controller.signal
    )
      .then((payload) => {
        if (controller.signal.aborted) {
          return
        }

        setThreadMessages(threadMessagesFromApi(payload.messages))
        setMessagesStatus("ready")
        setActiveSession((current) => current?.sessionId === sessionId && current.runMode !== payload.runMode ? { ...current, runMode: payload.runMode } : current)
        bumpTranscript()
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return
        }

        if (error instanceof DOMException && error.name === "AbortError") {
          return
        }

        setThreadMessages([])
        setMessagesStatus("error")
        bumpTranscript()
      })

    return () => {
      controller.abort()
    }
  }, [activeSession?.sessionId, bumpTranscript, runHarnessId])

  const openSession = React.useCallback((session: SessionInfo) => {
    if (viewedSessionIdRef.current === session.sessionId) {
      return
    }
    changeConversation()
    skipTranscriptLoadRef.current = false
    viewedSessionIdRef.current = session.sessionId
    setForkError(null)
    setRunSessionId(session.sessionId)
    setRunCwd(session.cwd?.trim() || "")
    setThreadMessages([])
    setMessagesStatus("loading")
    setActiveSession(session)
  }, [])

  const forkFrom = React.useCallback(
    async (input: ForkFromInput) => {
      const { runCwd, runHarnessId, runSessionId } = latest.current
      if (!runHarnessId || !runSessionId || forkingRef.current) {
        return
      }
      if (input.message.role !== "assistant" || input.message.status !== "complete") {
        return
      }

      const index = input.messages.findIndex(
        (message) => message.id === input.message.id
      )
      if (index < 0) {
        return
      }

      const kept = input.messages.slice(0, index + 1)
      const completeAssistants = input.messages.filter(
        (message) =>
          message.role === "assistant" && message.status === "complete"
      )
      const isLast = completeAssistants.at(-1)?.id === input.message.id

      forkingRef.current = true
      setForking(true)
      setForkError(null)
      try {
        let upToMessageId: string | undefined
        if (!isLast) {
          upToMessageId = input.message.transcriptUuid
          if (!upToMessageId) {
            const payload = await listSessionThread(
              runHarnessId,
              runSessionId
            )
            const transcript = threadMessagesFromApi(payload.messages)
            const transcriptAssistants = transcript.filter(
              (message) => message.role === "assistant"
            )
            const assistantIndex = completeAssistants.findIndex(
              (message) => message.id === input.message.id
            )
            upToMessageId = transcriptAssistants[assistantIndex]?.transcriptUuid
          }
          if (!upToMessageId) {
            setForkError("needs_transcript")
            return
          }
        }

        const created = await forkSession(runHarnessId, runSessionId, {
          stem: input.stem,
          ...(upToMessageId === undefined ? {} : { upToMessageId }),
        })

        changeConversation()
        skipTranscriptLoadRef.current = true
        viewedSessionIdRef.current = created.sessionId
        setThreadMessages(kept)
        setMessagesStatus("ready")
        setRunSessionId(created.sessionId)
        setRunCwd(created.cwd?.trim() || runCwd)
        setActiveSession(created)
        bumpTranscript()
        prependSession(created)
        refresh()
      } catch (error: unknown) {
        setForkError(errorMessage(error, "failed"))
      } finally {
        forkingRef.current = false
        setForking(false)
      }
    },
    [bumpTranscript, prependSession, refresh]
  )

  const bindRunSession = React.useCallback(
    (sessionId: string, seed?: { firstPrompt?: string; cwd?: string; previousSessionId?: string; runMode?: SessionRunMode }) => {
      const viewed = viewedSessionIdRef.current
      if (viewed !== null && viewed !== sessionId && viewed !== seed?.previousSessionId) {
        return
      }
      viewedSessionIdRef.current = sessionId
      skipTranscriptLoadRef.current = true
      setRunSessionId(sessionId)
      if (seed?.cwd) setRunCwd(seed.cwd)
      setRunModePending(false)
      const { groups, runCwd, runMode } = latest.current
      const listed = groups
        .flatMap((group) => group.sessions)
        .find((session) => session.sessionId === sessionId)
      const prompt = seed?.firstPrompt?.trim() ?? ""
      const next: SessionInfo = {
        ...(listed ?? {
          ...liveSessionStub(sessionId, seed?.cwd ?? runCwd, seed?.runMode ?? runMode),
          ...(prompt === "" ? {} : { firstPrompt: prompt, summary: prompt }),
        }),
        ...(seed?.runMode ? { runMode: seed.runMode } : {}),
      }
      setActiveSession((current) =>
        current?.sessionId === sessionId
          ? ((seed?.cwd && seed.cwd !== current.cwd) || (seed?.runMode && seed.runMode !== current.runMode)
            ? { ...current, ...(seed.cwd ? { cwd: seed.cwd } : {}), ...(seed.runMode ? { runMode: seed.runMode } : {}) } : current)
          : { ...next, ...(seed?.runMode ? { runMode: seed.runMode } : {}) }
      )
      if (listed === undefined || listed.runMode !== next.runMode) {
        prependSession(next)
      }
    },
    [prependSession, setRunModePending]
  )

  const [deleting, setDeleting] = React.useState<{ session: SessionInfo; harness: NonNullable<typeof runHarnessId> }>()
  const remove = React.useCallback((session: SessionInfo) => {
    const harness = latest.current.runHarnessId
    if (harness) setDeleting({ session, harness })
  }, [])

  const highlightedSessionId = activeSession?.sessionId ?? runSessionId
  const canFork = Boolean(
    runHarnessId === "claude" && runSessionId && !forking
  )

  React.useEffect(() => {
    setLocalLiveSessionIds(new Set())
  }, [runHarnessId])

  const beginLiveSession = React.useCallback((sessionId: string) => {
    if (sessionId.trim() === "") {
      return
    }
    setLocalLiveSessionIds((current) => {
      if (current.has(sessionId)) {
        return current
      }
      const next = new Set(current)
      next.add(sessionId)
      return next
    })
  }, [])

  const endLiveSession = React.useCallback((sessionId: string) => {
    setLocalLiveSessionIds((current) => {
      if (!current.has(sessionId)) {
        return current
      }
      const next = new Set(current)
      next.delete(sessionId)
      return next
    })
  }, [])

  const reloadThread = React.useCallback(async () => {
    const { activeSession, runHarnessId } = latest.current
    if (!activeSession || !runHarnessId) {
      return [] as AgentThreadMessage[]
    }
    const payload = await listSessionThread(runHarnessId, activeSession.sessionId)
    const next = threadMessagesFromApi(payload.messages)
    setThreadMessages(next)
    bumpTranscript()
    return next
  }, [bumpTranscript])

  const runningSessionIds = React.useMemo(() => {
    if (localLiveSessionIds.size === 0) {
      return polledRunningSessionIds
    }
    const merged = new Set(polledRunningSessionIds)
    for (const sessionId of localLiveSessionIds) {
      merged.add(sessionId)
    }
    return merged
  }, [localLiveSessionIds, polledRunningSessionIds])

  const listValue = React.useMemo<SessionListValue>(
    () => ({
      groups,
      activeCwd,
      status,
      error,
      refreshing,
      refresh,
      loadMore,
      setPinned,
      archive,
      setTags,
      rename,
      remove,
      prependSession,
    }),
    [
      activeCwd,
      archive,
      error,
      groups,
      loadMore,
      prependSession,
      refresh,
      refreshing,
      remove,
      rename,
      setPinned,
      setTags,
      status,
    ]
  )

  const activeValue = React.useMemo<ActiveSessionValue>(
    () => ({
      conversationKey,
      activeSession,
      runCwd,
      runSessionId,
      highlightedSessionId,
      runMode,
      runModeLocked: Boolean(activeSession || runSessionId || modePending),
      canFork,
      forking,
      forkError,
    }),
    [
      activeSession,
      canFork,
      conversationKey,
      forkError,
      forking,
      highlightedSessionId,
      runMode,
      modePending,
      runCwd,
      runSessionId,
    ]
  )

  const threadValue = React.useMemo<ChatThreadValue>(
    () => ({ threadMessages, messagesStatus, transcriptEpoch }),
    [messagesStatus, threadMessages, transcriptEpoch]
  )

  const actions = React.useMemo<ChatSessionActions>(
    () => ({
      openSession,
      closeSession,
      startNewChat,
      setDraftCwd,
      setDraftRunMode,
      setRunModePending,
      forkFrom,
      bindRunSession,
      reloadThread,
    }),
    [
      bindRunSession,
      closeSession,
      forkFrom,
      openSession,
      reloadThread,
      setDraftCwd,
      setDraftRunMode,
      setRunModePending,
      startNewChat,
    ]
  )

  const liveValue = React.useMemo<LiveSessionContextValue>(
    () => ({
      runningSessions,
      beginLiveSession,
      endLiveSession,
    }),
    [beginLiveSession, endLiveSession, runningSessions]
  )

  const liveStatusValue = React.useMemo<LiveSessionStatusContextValue>(
    () => ({
      runningSessionIds,
      warmSessionIds,
    }),
    [runningSessionIds, warmSessionIds]
  )

  return (
    <ChatSessionActionsContext.Provider value={actions}>
      <SessionListContext.Provider value={listValue}>
        <ActiveSessionContext.Provider value={activeValue}>
          <ChatThreadContext.Provider value={threadValue}>
            <LiveSessionContext.Provider value={liveValue}>
              <LiveSessionStatusContext.Provider value={liveStatusValue}>
                {children}
                {deleting && deleting.harness === runHarnessId && <DeleteSessionDialog
                  key={deleting.session.sessionId}
                  harness={deleting.harness} session={deleting.session} onDismiss={() => setDeleting(undefined)}
                  onConfirm={async revision => {
                    const { sessionId } = deleting.session
                    await removeProject(sessionId, revision)
                    forgetMotion(deleting.harness, sessionId)
                    const current = latest.current
                    if (current.runHarnessId === deleting.harness &&
                      (current.activeSession?.sessionId === sessionId || current.runSessionId === sessionId)) closeSession()
                    setDeleting(undefined)
                  }} />}
              </LiveSessionStatusContext.Provider>
            </LiveSessionContext.Provider>
          </ChatThreadContext.Provider>
        </ActiveSessionContext.Provider>
      </SessionListContext.Provider>
    </ChatSessionActionsContext.Provider>
  )
}

function useRequiredContext<T>(context: React.Context<T | null>, hook: string) {
  const value = React.useContext(context)

  if (!value) {
    throw new Error(`${hook} must be used within a ChatSessionProvider.`)
  }

  return value
}

/** Project groups and list operations; changes when the list refreshes. */
export function useSessionList() {
  return useRequiredContext(SessionListContext, "useSessionList")
}

/** The opened / bound session and its run cwd; changes on open, close and fork. */
export function useActiveSession() {
  return useRequiredContext(ActiveSessionContext, "useActiveSession")
}

/** Transcript messages and load status; changes on every streamed update. */
export function useChatThread() {
  return useRequiredContext(ChatThreadContext, "useChatThread")
}

/** Session commands with stable identity. */
export function useChatSessionActions() {
  return useRequiredContext(ChatSessionActionsContext, "useChatSessionActions")
}
