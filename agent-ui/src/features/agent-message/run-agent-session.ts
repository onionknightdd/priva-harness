import type { ContextWindow } from "./model-context"
import type { InteractionResponse } from "./interaction-data"
import type { MessageAttachment } from "./message-attachment"
import { messageTextWithAttachments } from "./message-attachment-text"
import { parseStreamFrame, type StreamFrame } from "./run-stream-reducer"

export type AgentRunHarness = "claude" | "pi"
export type AgentRunEffort = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
export type AgentRunInit = {
  text: string; attachments?: MessageAttachment[]; imagePaths?: string[]; model: string; harness: AgentRunHarness
  cwd: string; contextWindow?: ContextWindow; effort?: AgentRunEffort; sessionId?: string; fork?: boolean; promptSuggestions?: boolean
  runMode?: "agent" | "code"
  enabledPluginIds?: readonly string[]
  theme?: "light" | "dark"
}

type Handlers = {
  onFrame: (frame: StreamFrame) => void
  onError: (message: string) => void
  onConnection: (connected: boolean) => void
  onSession: (id: string) => void
  onRebind?: (previous: string, next: string) => void
}
type Waiter = { resolve: () => void; reject: (error: Error) => void; sentEpoch?: number; acknowledged?: boolean }

export type AgentSessionConnection = ReturnType<typeof connectAgentSession>

/** Commands are sent once; reconnection only subscribes with the last session cursor. */
export function connectAgentSession(target: { harness: AgentRunHarness; sessionId?: string }, handlers: Handlers) {
  let sessionId = target.sessionId
  let socket: WebSocket
  let closed = false
  let retry: ReturnType<typeof setTimeout> | undefined
  let retryDelay = 300
  let connectionEpoch = 0
  let cursor: { streamId: string; seq: number } | undefined
  let activeRunId: string | undefined
  const pending = new Map<string, Waiter & { abortOnStart?: boolean }>()
  const replies = new Map<string, Waiter>()
  const idleWaiters: Array<() => void> = []
  const toolWaiters: Array<() => void> = []
  const tools = new Set<string>()
  const queued: Array<{ text: string; runId?: string; requestId?: string }> = []

  const notifyIdle = () => {
    if (activeRunId || pending.size) return
    for (const resolve of idleWaiters.splice(0)) resolve()
  }
  const send = (frame: Record<string, unknown>) => {
    if (closed) throw new Error("Session connection is closed")
    const text = JSON.stringify(frame)
    const runId = frame.type === "run.start" ? String(frame.runId) : undefined
    const requestId = typeof frame.requestId === "string" ? frame.requestId : undefined
    if (socket.readyState === WebSocket.OPEN) {
      const waiter = runId ? pending.get(runId) : undefined
      if (waiter) waiter.sentEpoch = connectionEpoch
      socket.send(text)
    } else queued.push({ text, runId, requestId })
  }
  const connect = () => {
    const epoch = ++connectionEpoch
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:"
    socket = new WebSocket(`${protocol}//${window.location.host}/api/sandbox/agent/ws/session`)
    socket.addEventListener("open", () => {
      retryDelay = 300
      handlers.onConnection(true)
      if (sessionId) socket.send(JSON.stringify({ type: "session.subscribe", harness: target.harness,
        sessionId, sinceSeq: cursor?.seq ?? 0, ...(cursor ? { streamId: cursor.streamId } : {}) }))
      for (const command of queued.splice(0)) {
        if (command.requestId && !replies.has(command.requestId)) continue
        const waiter = command.runId ? pending.get(command.runId) : undefined
        if (waiter) waiter.sentEpoch = epoch
        socket.send(command.text)
      }
    })
    socket.addEventListener("message", (event) => {
      let raw: unknown
      try { raw = JSON.parse(String(event.data)) } catch { handlers.onError("Invalid agent frame"); return }
      const frame = parseStreamFrame(raw)
      if (!frame) return
      if (frame.type === "session.rebound" && frame.nextSessionId) {
        const previous = sessionId
        sessionId = frame.nextSessionId
        cursor = undefined
        activeRunId = undefined
        tools.clear()
        for (const resolve of toolWaiters.splice(0)) resolve()
        if (previous) handlers.onRebind?.(previous, sessionId)
        handlers.onSession(sessionId)
        handlers.onFrame(frame)
        notifyIdle()
        return
      }
      if (frame.sessionId && frame.sessionId !== sessionId) {
        sessionId = frame.sessionId
        handlers.onSession(sessionId)
      }
      if (frame.type === "replay.gap") { cursor = undefined; return }
      if (frame.streamId && frame.seq !== undefined) {
        if (frame.type !== "session.snapshot" && cursor?.streamId === frame.streamId && frame.seq <= cursor.seq) return
        cursor = { streamId: frame.streamId, seq: frame.seq }
      }
      if (frame.type === "session.snapshot") {
        activeRunId = frame.activeRunId
        tools.clear()
        for (const id of frame.runningToolIds ?? []) tools.add(id)
        if (!frame.runningToolIds && activeRunId) for (const message of frame.messages ?? []) {
          for (const block of message.blocks ?? []) if (block.type === 'tool_use' && block.tool && block.tool.status !== 'completed') tools.add(block.id)
        }
        // A fresh snapshot after restart is authoritative; do not retry an uncertain start.
        for (const [id, waiter] of epoch > 1 ? pending : []) {
          if (waiter.sentEpoch === undefined || waiter.sentEpoch >= epoch) continue
          const message = frame.messages?.find((item) => item.id === id)
          if (message?.status === "streaming" || id === activeRunId) continue
          pending.delete(id)
          if (message || waiter.acknowledged) waiter.resolve()
          else waiter.reject(new Error("The connection changed before the run could be confirmed"))
        }
      }
      if (frame.type === "run.started") {
        activeRunId = frame.runId
        const waiter = frame.runId ? pending.get(frame.runId) : undefined
        if (waiter && frame.driver === "terminal") waiter.acknowledged = true
        if (waiter?.abortOnStart && sessionId) {
          waiter.abortOnStart = false
          send({ type: "run.abort", harness: target.harness, sessionId, runId: activeRunId })
        }
      }
      if (frame.type === "tool.started" && frame.id) tools.add(frame.id)
      if (frame.type === "tool.completed" && frame.id) tools.delete(frame.id)
      if (frame.type === "run.completed" || frame.type === "run.failed" || frame.type === "run.aborted") {
        if (activeRunId === frame.runId) activeRunId = undefined
        const waiter = frame.runId ? pending.get(frame.runId) : undefined
        if (frame.runId) pending.delete(frame.runId)
        waiter?.resolve()
        tools.clear()
      }
      if (frame.type === "permission.resolved" && frame.resolution) {
        const requestId = frame.resolution.request.requestId
        replies.get(requestId)?.resolve()
        replies.delete(requestId)
      }
      if (frame.type === "session.config" && frame.requestId) {
        replies.get(frame.requestId)?.resolve()
        replies.delete(frame.requestId)
      }
      if (frame.type === "error" && frame.requestId) {
        replies.get(frame.requestId)?.reject(new Error(frame.message ?? "Session command failed"))
        replies.delete(frame.requestId)
      }
      if (frame.type === "error" && !frame.requestId) {
        if (frame.code === "run.start" && frame.runId) {
          pending.get(frame.runId)?.reject(new Error(frame.message ?? "Agent request failed"))
          pending.delete(frame.runId)
        }
        handlers.onError(frame.message ?? "Agent request failed")
      }
      handlers.onFrame(frame)
      if (!tools.size) for (const resolve of toolWaiters.splice(0)) resolve()
      notifyIdle()
    })
    socket.addEventListener("close", () => {
      handlers.onConnection(false)
      for (const reply of replies.values()) reply.reject(new Error("Connection lost before the response was confirmed"))
      replies.clear()
      if (closed) return
      if (!sessionId) {
        for (const waiter of pending.values()) waiter.reject(new Error("Disconnected before a session was confirmed; the request was not retried"))
        pending.clear()
        queued.length = 0
        notifyIdle()
        return
      }
      retry = setTimeout(connect, retryDelay)
      retryDelay = Math.min(5000, retryDelay * 2)
    })
  }
  connect()
  return {
    configure(init: Pick<AgentRunInit, "model" | "cwd" | "effort" | "contextWindow" | "promptSuggestions" | "enabledPluginIds">, requestId: string): Promise<void> {
      if (!sessionId) return Promise.reject(new Error("Model synchronization requires an existing session"))
      return new Promise((resolve, reject) => {
        replies.set(requestId, { resolve, reject })
        try { send({ ...init, type: "session.configure", harness: target.harness, sessionId, requestId }) }
        catch (error) { replies.delete(requestId); reject(error) }
      })
    },
    get sessionId() { return sessionId },
    start(init: AgentRunInit, runId: string): Promise<void> {
      return new Promise((resolve, reject) => {
        if (closed) { reject(new Error("Session connection is closed")); return }
        pending.set(runId, { resolve, reject })
        send({ ...init, attachments: undefined, text: messageTextWithAttachments(init.text, init.attachments),
          ...(init.imagePaths?.length ? { imagePaths: init.imagePaths } : {}),
          type: "run.start", runId, ...(sessionId ? { sessionId } : {}) })
      })
    },
    respondPermission(response: InteractionResponse): Promise<void> {
      if (!sessionId || closed || socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Connection unavailable"))
      if (replies.has(response.requestId)) return Promise.reject(new Error("A response is already being submitted"))
      return new Promise((resolve, reject) => {
        replies.set(response.requestId, { resolve, reject })
        try { socket.send(JSON.stringify({ type: "permission.respond", harness: target.harness, sessionId, ...response })) }
        catch (error) { replies.delete(response.requestId); reject(error) }
      })
    },
    waitForIdle: () => activeRunId || pending.size ? new Promise<void>((resolve) => idleWaiters.push(resolve)) : Promise.resolve(),
    waitForTools: () => tools.size ? new Promise<void>((resolve) => toolWaiters.push(resolve)) : Promise.resolve(),
    abort() {
      // Only dispatched turns are in pending. Never abort a queued follow-up
      // or send an untargeted abort after waitForTools has already gone idle.
      const runId = activeRunId ?? pending.keys().next().value
      if (!runId) return
      if (sessionId) send({ type: "run.abort", harness: target.harness, sessionId, runId })
      else {
        const waiter = pending.get(runId)
        if (waiter) waiter.abortOnStart = true
      }
      return runId
    },
    stopTask: (taskId: string) => { if (sessionId) send({ type: "task.stop", harness: target.harness, sessionId, taskId }) },
    disconnect: () => {
      closed = true
      clearTimeout(retry)
      socket.close()
      for (const reply of replies.values()) reply.reject(new Error("Session connection is closed"))
      replies.clear()
      for (const waiter of pending.values()) waiter.resolve()
      pending.clear(); activeRunId = undefined; tools.clear(); queued.length = 0
      for (const resolve of toolWaiters.splice(0)) resolve()
      notifyIdle()
    },
  }
}
