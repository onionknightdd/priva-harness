import assert from "node:assert/strict"
import { test } from "node:test"
import { connectAgentSession } from "../../../src/features/agent-message/run-agent-session.ts"
import { applyThreadStreamFrame, mergeSnapshotMessages } from "../../../src/features/agent-message/run-stream-reducer.ts"
import type { AgentThreadMessage } from "../../../src/features/agent-message/agent-message-data.ts"
import { uiActionMessage } from "../../../src/features/agent-message/ui-action.ts"

class Socket extends EventTarget {
  static readonly OPEN = 1
  static readonly CONNECTING = 0
  static instances: Socket[] = []
  readyState = 0
  sent: Record<string, unknown>[] = []
  constructor(readonly url: string) { super(); Socket.instances.push(this) }
  open() { this.readyState = 1; this.dispatchEvent(new Event("open")) }
  send(text: string) { this.sent.push(JSON.parse(text)) }
  frame(frame: Record<string, unknown>) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ v: 2, streamId: "stream", harness: "claude", sessionId: "session", ...frame }) })) }
  close() { this.readyState = 3; this.dispatchEvent(new Event("close")) }
}

for (const harness of ["claude", "pi"] as const) test(`${harness} carries the complete UI action to the model while restoring a readable user message`, async () => {
  const originals = ["window", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { protocol: "http:", host: "localhost" } } })
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket })
  const action = { name: "explore_region", surfaceId: "main", sourceComponentId: "explore", timestamp: "2026-11-15T00:00:00Z", context: { region: "North America" }, userMessage: "Explore North America" }
  const text = uiActionMessage({ messageId: "sales-reply", embedId: "sales-ui" }, action)
  const user: AgentThreadMessage = { id: "run:user", role: "user", content: text, createdAt: "2026-11-15T00:00:00Z", status: "complete" }
  let messages: AgentThreadMessage[] = [{ id: "run", role: "assistant", content: "", createdAt: user.createdAt, status: "streaming" }]
  const connection = connectAgentSession({ harness, sessionId: "session" }, {
    onFrame: (frame) => {
      messages = frame.type === "session.snapshot"
        ? mergeSnapshotMessages(messages, frame.messages ?? [])
        : applyThreadStreamFrame(messages, "run", frame)
    },
    onError: () => {}, onSession: () => {}, onConnection: () => {},
  })
  try {
    const pending = connection.start({ text, harness, model: "model", cwd: "/work", enabledPluginIds: ["agent-dashboard"] }, "run")
    const socket = Socket.instances.at(-1)!
    socket.open()
    assert.equal(socket.sent.find((frame) => frame.type === "run.start")?.text, text)
    socket.frame({ type: "run.started", runId: "run", seq: 1, userMessage: user })
    assert.equal(messages.find((message) => message.role === "user")?.content, action.userMessage)
    assert.deepEqual(messages.find((message) => message.role === "user")?.uiAction, { version: 1, pluginId: "agent-dashboard", messageId: "sales-reply", embedId: "sales-ui", action })
    socket.frame({ type: "run.completed", runId: "run", seq: 2 })
    await pending
    socket.frame({ type: "session.snapshot", seq: 3, messages: [user] })
    assert.equal(messages[0]?.content, action.userMessage)
    assert.equal(messages[0]?.uiAction?.embedId, "sales-ui")
    assert.equal(socket.sent.filter((frame) => frame.type === "run.start").length, 1)
  } finally {
    connection.disconnect()
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key) }
  }
})

for (const harness of ["claude", "pi"] as const) test(`${harness} context configuration waits for the matching acknowledgment and rejects failure`, async () => {
  const originals = ["window", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { protocol: "http:", host: "localhost" } } })
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket })
  const connection = connectAgentSession({ harness, sessionId: "session" }, { onFrame: () => {}, onError: () => {}, onSession: () => {}, onConnection: () => {} })
  try {
    const socket = Socket.instances.at(-1)!
    socket.open()
    let confirmed = false
    const pending = connection.configure({ model: "profile:custom", cwd: "/work", contextWindow: 1000000 }, "window")
      .then(() => { confirmed = true })
    assert.deepEqual(socket.sent.at(-1), { type: "session.configure", harness, sessionId: "session", requestId: "window",
      model: "profile:custom", cwd: "/work", contextWindow: 1000000 })
    socket.frame({ type: "session.config", seq: 1, requestId: "older" })
    await Promise.resolve()
    assert.equal(confirmed, false)
    socket.frame({ type: "session.config", seq: 2, requestId: "window" })
    await pending
    const rejected = assert.rejects(connection.configure({ model: "profile:custom", cwd: "/work", contextWindow: 200000 }, "shrink"), /Compaction failed/)
    socket.frame({ type: "error", code: "session.configure", requestId: "shrink", message: "Compaction failed" })
    await rejected
  } finally {
    connection.disconnect()
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key) }
  }
})

test("stopping before a session is assigned aborts only the dispatched run once it starts", async () => {
  const originals = ["window", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { protocol: "http:", host: "localhost" } } })
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket })
  const connection = connectAgentSession({ harness: "claude" }, {
    onFrame: () => {}, onError: assert.fail, onSession: () => {}, onConnection: () => {},
  })
  try {
    const socket = Socket.instances.at(-1)!
    socket.open()
    const run = connection.start({ text: "first", cwd: "/work", model: "model", harness: "claude" }, "run")
    assert.equal(connection.abort(), "run")
    assert.equal(socket.sent.length, 1)
    socket.frame({ type: "run.started", runId: "run", seq: 1 })
    assert.deepEqual(socket.sent[1], { type: "run.abort", harness: "claude", runId: "run", sessionId: "session" })
    socket.frame({ type: "run.aborted", runId: "run", seq: 2 })
    await run
    assert.equal(connection.abort(), undefined)
    assert.equal(socket.sent.length, 2)
  } finally {
    connection.disconnect()
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key) }
  }
})

test("a response completion leaves the session connected for task notices and another response", async () => {
  const originals = ["window", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { protocol: "http:", host: "localhost" } } })
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket })
  const events: string[] = []
  const errors: string[] = []
  const connection = connectAgentSession({ harness: "claude" }, { onFrame: (frame) => events.push(frame.type ?? ""), onError: (error) => errors.push(error), onSession: () => {}, onConnection: () => {} })
  try {
    const socket = Socket.instances.at(-1)!
    const init = { text: "start", cwd: "/work", model: "model", harness: "claude" as const }
    const first = connection.start(init, "one")
    socket.open()
    assert.equal(socket.sent[0]?.type, "run.start")
    socket.frame({ type: "run.started", runId: "one", seq: 1 })
    socket.frame({ type: "run.completed", runId: "one", seq: 2 })
    await first
    assert.equal(socket.readyState, Socket.OPEN)
    await connection.waitForIdle()
    socket.frame({ type: "task.notification", seq: 3, task: { taskId: "job", status: "completed", kind: "bash" } })
    socket.frame({ type: "task.notification", seq: 3, task: { taskId: "job", status: "completed", kind: "bash" } })
    const second = connection.start({ ...init, text: "again" }, "two")
    socket.frame({ type: "run.started", runId: "two", seq: 4 })
    socket.frame({ type: "error", code: "task.stop", message: "Task no longer exists" })
    assert.deepEqual(errors, ["Task no longer exists"])
    socket.frame({ type: "run.completed", runId: "two", seq: 5 })
    await second
    assert.equal(events.filter((type) => type === "task.notification").length, 1)
    connection.stopTask("job")
    assert.deepEqual(socket.sent.at(-1), { type: "task.stop", harness: "claude", sessionId: "session", taskId: "job" })
    const uncertain = assert.rejects(connection.start(init, "uncertain"), /before the run could be confirmed/)
    socket.close()
    const queued = connection.start(init, "queued")
    await new Promise((resolve) => setTimeout(resolve, 350))
    const reconnected = Socket.instances.at(-1)!
    reconnected.open()
    assert.deepEqual(reconnected.sent[0], { type: "session.subscribe", harness: "claude", sessionId: "session", streamId: "stream", sinceSeq: 5 })
    assert.equal(reconnected.sent[1]?.runId, "queued")
    assert.equal(reconnected.sent.length, 2)
    reconnected.frame({ type: "session.snapshot", seq: 5, messages: [], tasks: [] })
    await uncertain
    reconnected.frame({ type: "run.started", seq: 6, runId: "queued" })
    reconnected.frame({ type: "run.completed", seq: 7, runId: "queued" })
    await queued
  } finally {
    connection.disconnect()
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key) }
  }
})

test("late task frames update the owning reply without changing the current reply", () => {
  const base = { role: "assistant" as const, content: "", createdAt: new Date(0).toISOString(), status: "complete" as const }
  const messages: AgentThreadMessage[] = [{ ...base, id: "old", blocks: [{ type: "tool_use", blockId: "tool", index: 0, id: "tool", name: "bash" }] }, { ...base, id: "new", status: "streaming" }]
  const next = applyThreadStreamFrame(messages, "new", { type: "task.notification", task: { taskId: "job", toolUseId: "tool", kind: "bash", status: "cancelled" } })
  assert.equal(next[0]?.blocks?.[0]?.type === "tool_use" && next[0].blocks[0].tool?.backgroundTask?.status, "cancelled")
  assert.equal(next[1]?.status, "streaming")
  assert.equal(next.length, 2)
})

test("reconnect settles an acknowledged TUI turn whose native transcript uses different message IDs", async () => {
  const originals = ["window", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { protocol: "http:", host: "localhost" } } })
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket })
  const connection = connectAgentSession({ harness: "claude" }, { onFrame: () => {}, onError: () => {}, onSession: () => {}, onConnection: () => {} })
  try {
    const socket = Socket.instances.at(-1)!
    socket.open()
    const done = connection.start({ text: "hello", cwd: "/work", model: "model", harness: "claude", theme: "dark" }, "client-run")
    assert.equal(socket.sent[0]?.theme, "dark")
    socket.frame({ type: "run.started", runId: "client-run", driver: "terminal", seq: 1 })
    socket.close()
    await new Promise((resolve) => setTimeout(resolve, 350))
    const reconnected = Socket.instances.at(-1)!
    reconnected.open()
    reconnected.frame({ type: "session.snapshot", seq: 3, messages: [
      { id: "native-user-uuid", role: "user", content: "hello", status: "complete", createdAt: new Date().toISOString() },
      { id: "native-assistant-uuid", role: "assistant", content: "reply", status: "complete", createdAt: new Date().toISOString() },
    ], tasks: [] })
    await done
    await connection.waitForIdle()
    assert.deepEqual(reconnected.sent.map((frame) => frame.type), ["session.subscribe"])
  } finally {
    connection.disconnect()
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key) }
  }
})

test("interaction submission waits for acknowledgment, allows retry and never replays an uncertain decision", async () => {
  const originals = ["window", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { protocol: "http:", host: "localhost" } } })
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket })
  const connectionErrors: string[] = []
  const connection = connectAgentSession({ harness: "pi", sessionId: "session" }, { onFrame: () => {}, onError: (error) => connectionErrors.push(error), onSession: () => {}, onConnection: () => {} })
  const request = { kind: "tool", requestId: "one", tool: "extension", expiresAt: 100 }
  try {
    const socket = Socket.instances.at(-1)!
    await assert.rejects(connection.respondPermission({ requestId: "one", decision: "allow" }), /unavailable/)
    socket.open()
    socket.frame({ type: "permission.requested", request, seq: 1 })
    let acknowledged = false
    const sending = connection.respondPermission({ requestId: "one", decision: "allow" }).then(() => { acknowledged = true })
    await assert.rejects(connection.respondPermission({ requestId: "one", decision: "deny" }), /already being submitted/)
    assert.deepEqual(socket.sent.at(-1), { type: "permission.respond", harness: "pi", sessionId: "session", requestId: "one", decision: "allow" })
    assert.equal(acknowledged, false)
    const rejected = assert.rejects(sending, /Try again/)
    socket.frame({ type: "error", requestId: "one", code: "permission.respond", message: "Try again" })
    await rejected
    assert.deepEqual(connectionErrors, [])
    const retry = connection.respondPermission({ requestId: "one", decision: "deny" })
    socket.frame({ type: "permission.resolved", seq: 2, resolution: { request, decision: "deny", reason: "skipped" } })
    await retry
    const uncertain = assert.rejects(connection.respondPermission({ requestId: "two", decision: "allow" }), /before the response was confirmed/)
    socket.close()
    await uncertain
    await new Promise((resolve) => setTimeout(resolve, 350))
    const reconnected = Socket.instances.at(-1)!
    reconnected.open()
    assert.equal(reconnected.sent.length, 1)
    assert.equal(reconnected.sent[0]?.type, "session.subscribe")
  } finally {
    connection.disconnect()
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key) }
  }
})


test("native /clear changes the session address and resets the replay cursor on the existing connection", async () => {
  const originals = ["window", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { protocol: "http:", host: "localhost" } } })
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket })
  const rebound: string[] = []
  const connection = connectAgentSession({ harness: "claude", sessionId: "session" }, {
    onFrame: () => {}, onError: () => {}, onSession: () => {}, onConnection: () => {},
    onRebind: (previous, next) => rebound.push(`${previous}->${next}`),
  })
  try {
    const socket = Socket.instances.at(-1)!
    socket.open()
    socket.frame({ type: "session.snapshot", seq: 30, messages: [], tasks: [] })
    socket.frame({ type: "session.rebound", seq: 31, nextSessionId: "after-clear" })
    socket.frame({ type: "session.snapshot", sessionId: "after-clear", streamId: "next-stream", seq: 0, messages: [], tasks: [] })
    assert.deepEqual(rebound, ["session->after-clear"])
    assert.equal(connection.sessionId, "after-clear")
    socket.close()
    await new Promise((resolve) => setTimeout(resolve, 350))
    const resumed = Socket.instances.at(-1)!
    resumed.open()
    assert.deepEqual(resumed.sent[0], { type: "session.subscribe", harness: "claude", sessionId: "after-clear", streamId: "next-stream", sinceSeq: 0 })
  } finally {
    connection.disconnect()
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key) }
  }
})

test("a native snapshot preserves running tools until their completion or session rebind", async () => {
  const originals = ["window", "WebSocket"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { protocol: "http:", host: "localhost" } } })
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket })
  const connection = connectAgentSession({ harness: "claude", sessionId: "session" }, { onFrame: () => {}, onError: () => {}, onSession: () => {}, onConnection: () => {} })
  try {
    const socket = Socket.instances.at(-1)!
    socket.open()
    socket.frame({ type: "session.snapshot", seq: 1, activeRunId: "native", runningToolIds: ["tool"], messages: [], tasks: [] })
    let ready = false
    const pending = connection.waitForTools().then(() => { ready = true })
    await Promise.resolve()
    assert.equal(ready, false)
    socket.frame({ type: "tool.completed", id: "tool", runId: "native", seq: 2 })
    await pending
    socket.frame({ type: "session.snapshot", seq: 3, activeRunId: "native", runningToolIds: ["next"], messages: [], tasks: [] })
    const next = connection.waitForTools()
    socket.frame({ type: "session.rebound", seq: 4, nextSessionId: "resumed" })
    await next
  } finally {
    connection.disconnect()
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key) }
  }
})
