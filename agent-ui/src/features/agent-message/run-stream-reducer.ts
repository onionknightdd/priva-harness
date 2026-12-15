import type { ContextWindow } from "./model-context"
import { dequal } from "dequal"
import type { AgentRunEffort } from './run-agent-session'
import type { ContextUsage } from './context-usage'

import type { InteractionRequest, InteractionResolution } from './interaction-data'
import type { BackgroundTask, TaskNotification, TaskReplyTarget } from "./background-task-store"
import { isWorkflowStatus, settleWorkflowCards, workflowFromSnapshot } from "./workflow-data"
import {
  textFromBlocks,
  type AgentThreadMessage,
  type NestedAgent,
  type StreamBlock,
  type ToolCard,
  type ToolResultMetadata,
  type WorkflowCard,
} from "./agent-message-data"
import { applyThreadCompactFrame, reconcileCompactMarker } from "./slash-command-envelope"
import { settledRunDuration } from "./process-elapsed"
import { frameAtMs, freezeMessageThinking, stampMessageThinkingTimes } from "./thinking-time"
import { restoreUserMessageAttachments } from "./message-attachment-text"

const STREAM_PROTOCOL_VERSION = 2

export type StreamFrame = ToolResultMetadata & {
  replay?: true
  prompts?: string[]
  config?: { contextWindow: ContextWindow; runMode?: "agent" | "code"; model: string; profileId?: string; effort?: AgentRunEffort; effortLevels?: readonly AgentRunEffort[]; cwd: string; context: ContextUsage; enabledPluginIds: string[] }
  runningToolIds?: string[]
  nextSessionId?: string
  driver?: "terminal"
  requestId?: string
  request?: InteractionRequest
  resolution?: InteractionResolution
  interactions?: InteractionRequest[]
  messageTargetId?: string
  notification?: TaskNotification
  replyTo?: TaskReplyTarget
  streamId?: string
  task?: BackgroundTask
  tasks?: BackgroundTask[]
  messages?: AgentThreadMessage[]
  userMessage?: AgentThreadMessage
  compactMessage?: AgentThreadMessage
  compactAfterMessageId?: string
  reason?: "manual" | "auto"
  activeRunId?: string
  tokens?: number
  durationMs?: number
  v?: number
  type?: string
  code?: string
  message?: string
  sessionId?: string
  parentToolUseId?: string
  parentToolCallId?: string
  agentId?: string
  messageId?: string
  blockId?: string
  index?: number
  kind?: string
  text?: string
  id?: string
  name?: string
  input?: unknown
  chunk?: string
  channel?: string
  ok?: boolean
  output?: string
  status?: string
  mime?: string
  b64?: string
  url?: string
  alt?: string
  blocks?: unknown
  deliveryId?: string
  body?: string
  source?: string
  senderName?: string
  workflow?: unknown
  workflowToolUseId?: string
  summary?: string
  prompt?: string
  result?: string
  ts?: number
  runId?: string
  seq?: number
  firstSeq?: number
  lastSeq?: number
}

export function parseStreamFrame(raw: unknown): StreamFrame | undefined {
  if (typeof raw !== "object" || raw === null) {
    return undefined
  }
  const frame = raw as StreamFrame
  if (typeof frame.type !== "string" || frame.type === "") {
    return undefined
  }
  if (frame.v !== undefined && frame.v !== STREAM_PROTOCOL_VERSION) {
    return undefined
  }
  return frame
}

/**
 * A session snapshot usually repeats the transcript the thread already shows.
 * Reuse identical messages and, when order and membership also match, the
 * array itself so a reconnect skips regrouping and re-indexing the thread.
 * A native snapshot can replace provisional IDs; retain the mounted identity
 * using the explicit renderId supplied by the terminal projection.
 */
export function mergeSnapshotMessages(
  current: AgentThreadMessage[],
  snapshot: readonly AgentThreadMessage[]
): AgentThreadMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]))
  const byRenderId = new Map(current.map((message) => [message.renderId ?? message.id, message]))
  const merged = snapshot.map((rawMessage) => {
    const message = restoreUserMessageAttachments(rawMessage)
    const existing = byId.get(message.id) ?? byRenderId.get(message.renderId ?? message.id) ?? (message.renderId ? byId.get(message.renderId) : undefined)
    if (!existing) return message
    let next = existing.renderId || message.renderId || existing.id !== message.id
      ? { ...message, renderId: existing.renderId ?? existing.id }
      : message
    if (existing.aborted && message.status === "complete") next = { ...next, aborted: true }
    if (existing.stopping && message.status === "streaming") next = { ...next, stopping: true }
    const compact = reconcileCompactMarker(existing.compact, message.compact)
    if (compact !== message.compact) next = { ...next, compact }
    return dequal(existing, next) ? existing : next
  })
  return merged.length === current.length && merged.every((message, index) => message === current[index])
    ? current
    : merged
}

export function applyThreadStreamFrame(
  messages: readonly AgentThreadMessage[],
  assistantId: string,
  frame: StreamFrame
): AgentThreadMessage[] {
  if (frame.type === "task.updated" || frame.type === "task.notification" || frame.type === "tasks.snapshot") {
    const tasks = frame.task ? [frame.task] : frame.tasks ?? []
    // Every message is offered each task update, but only the one holding the
    // task's tool call changes. The rest keep their identity, so the memoized
    // message tree does not re-render the whole thread.
    return messages.map((message) => {
      const blocks = message.blocks
      if (!blocks?.some((block) => block.type === "tool_use" && tasks.some((task) => task.toolUseId === block.id))) return message
      return { ...message, blocks: blocks.map((block) => {
        if (block.type !== "tool_use") return block
        const task = tasks.find((task) => task.toolUseId === block.id)
        return task ? { ...block, tool: { ...block.tool, id: block.id, name: block.name, status: "completed", backgroundTask: task } } : block
      }) }
    })
  }
  const workflowId = frame.workflowToolUseId ?? frame.parentToolUseId
  const owner = workflowId === undefined ? undefined : messages.find((message) =>
    message.workflows?.some((workflow) => workflow.workflowToolUseId === workflowId) ||
    message.blocks?.some((block) => block.type === "tool_use" && block.id === workflowId))
  const targetId = owner?.id ?? frame.messageTargetId ?? assistantId
  if (frame.type === "run.started") {
    const next = [...messages]
    if (frame.userMessage && !next.some((message) => message.id === frame.userMessage?.id)) next.push(restoreUserMessageAttachments(frame.userMessage))
    const queued = next.findIndex((message) => message.id === targetId && message.status === "queued")
    if (queued >= 0) {
      next[queued] = {
        ...next[queued], status: "streaming", queueBehavior: undefined,
        createdAt: new Date(frameAtMs(frame)).toISOString(),
      }
    }
    if (!frame.userMessage && !frame.replyTo) return applyThreadCompactFrame(next, assistantId, frame)
    if (!next.some((message) => message.id === targetId)) next.push(emptyAssistant(targetId, frame))
    return applyThreadCompactFrame(next.map((message) => message.id === targetId ? { ...message, status: "streaming" } : message), assistantId, frame)
  }
  let current = [...messages]
  if (frame.type === "task.delivered") {
    current = applyThreadStreamFrame(current, assistantId, { ...frame, type: "task.updated" }).map((message) =>
      frame.notification?.turnId && message.id !== targetId && message.status === "streaming"
        ? { ...freezeMessageThinking(message, frameAtMs(frame)), status: "complete" } : message)
  }
  if (targetId && (frame.type?.startsWith("assistant.") || frame.type === "tool.started" || frame.type === "task.delivered") && !frame.parentToolUseId && !current.some((message) => message.id === targetId)) {
    current.push(emptyAssistant(targetId, frame))
  }
  if (targetId !== assistantId) current = current.filter((message) => message.id !== assistantId || message.role === "user" || message.content || message.blocks?.length)
  const withAssistant = current.map((message) =>
    message.id === targetId &&
    !frame.type?.startsWith("session.compact")
      ? applyStreamFrame(message, frame)
      : message
  )
  return applyThreadCompactFrame(withAssistant, assistantId, frame)
}

function withSettledDuration(message: AgentThreadMessage, frame: StreamFrame): AgentThreadMessage {
  const durationMs = settledRunDuration(message.createdAt, frame.ts, frame.durationMs)
  return durationMs === undefined ? message : { ...message, durationMs }
}

function visibleFailureText(visible: string, failure: string): string {
  const shown = visible.trim()
  if (shown !== "" && /^[A-Za-z][A-Za-z0-9_]*$/u.test(failure)) return shown
  return failure.trim() || shown
}

function emptyAssistant(id: string, frame: StreamFrame): AgentThreadMessage {
  return { id, role: "assistant", content: "", blocks: [], status: "streaming", createdAt: new Date(frame.ts ?? Date.now()).toISOString() }
}

export function applyStreamFrame(
  message: AgentThreadMessage,
  frame: StreamFrame
): AgentThreadMessage {
  const next = applyStreamContent(message, frame)
  return stampMessageThinkingTimes(message, next, frame, frameAtMs(frame))
}

function applyStreamContent(
  message: AgentThreadMessage,
  frame: StreamFrame
): AgentThreadMessage {
  if (frame.type === 'permission.resolved' && frame.resolution?.request.kind === 'question') {
    const interactions = message.interactions ?? []
    return interactions.some((item) => item.request.requestId === frame.resolution!.request.requestId) ? message : { ...message, interactions: [...interactions, frame.resolution] }
  }
  if (frame.type === "task.delivered" && frame.notification) {
    const blocks = message.blocks ?? []
    if (blocks.some((block) => block.type === "task_notification" && block.notification.id === frame.notification!.id)) return message
    return { ...message, blocks: [...blocks.map((block) => block.type === "tool_use" && block.id === frame.task?.toolUseId
      ? { ...block, tool: { ...block.tool, id: block.id, name: block.name, status: "completed" as const, backgroundTask: frame.task } } : block),
      { type: "task_notification", blockId: `notification:${frame.notification.id}`, index: blocks.length ? Math.max(...blocks.map((block) => block.index)) + 1 : 0, notification: frame.notification }] }
  }
  if (frame.type === "error" || frame.type === "run.failed") {
    const errorText = visibleFailureText(textFromBlocks(message.blocks ?? []), frame.message?.trim() || message.content)
    return { ...withSettledDuration(message, frame), content: errorText, status: "error", workflows: settleForegroundWorkflows(message, "failed") }
  }
  if (frame.type === "run.aborted") {
    return { ...withSettledDuration(message, frame), status: "complete", aborted: true, stopping: false, workflows: settleForegroundWorkflows(message, "cancelled") }
  }
  if (frame.type === "run.completed") {
    return { ...withSettledDuration(message, frame), status: "complete" }
  }

  if (frame.type?.startsWith("workflow.")) {
    return {
      ...withWorkflow(message, frame),
      content: textFromBlocks(message.blocks ?? []),
    }
  }

  const withUuid =
    frame.type === "assistant.message" &&
    frame.messageId &&
    !frame.parentToolUseId
      ? { ...message, transcriptUuid: frame.messageId }
      : message

  if (frame.parentToolUseId) {
    const nestedAgents = applyNested(withUuid.nestedAgents ?? [], frame)
    return {
      ...withUuid,
      nestedAgents,
      content: textFromBlocks(withUuid.blocks ?? []),
    }
  }

  const blocks = applyMainBlocks(withUuid.blocks ?? [], frame)
  return {
    ...withUuid,
    ...(frame.type?.startsWith("assistant.") && withUuid.status !== "error" ? { status: "streaming" as const } : {}),
    blocks,
    nestedAgents: applyNested(withUuid.nestedAgents ?? [], frame),
    content: textFromBlocks(blocks),
  }
}

function settleForegroundWorkflows(message: AgentThreadMessage, status: "failed" | "cancelled"): WorkflowCard[] | undefined {
  return message.workflows?.flatMap((workflow) => message.blocks?.some((block) =>
    block.type === "tool_use" && block.id === workflow.workflowToolUseId && block.tool?.backgroundTask)
    ? [workflow] : settleWorkflowCards([workflow], status) ?? [])
}

function applyMainBlocks(blocks: StreamBlock[], frame: StreamFrame): StreamBlock[] {
  switch (frame.type) {
    case "assistant.block_start":
      return upsertBlock(blocks, placeholderBlock(frame))
    case "assistant.delta":
      return appendText(blocks, frame, "text")
    case "assistant.thinking_delta":
      return appendText(blocks, frame, "thinking")
    case "assistant.image_delta":
      return upsertBlock(blocks, {
        type: "image",
        blockId: blockIdOf(frame),
        index: frame.index ?? 0,
        ...(frame.mime === undefined ? {} : { mime: frame.mime }),
        ...(frame.url === undefined ? {} : { url: frame.url }),
        ...(frame.b64 === undefined ? {} : { b64: frame.b64 }),
        ...(frame.alt === undefined ? {} : { alt: frame.alt }),
      })
    case "assistant.message":
      return mergeSnapshot(blocks, snapshotBlocks(frame.blocks))
    case "tool.input_delta":
      return applyToolInputDelta(blocks, frame)
    case "tool.started":
    case "tool.updated":
    case "tool.running":
    case "tool.progress":
    case "tool.completed":
      return syncTools(blocks, frame)
    default:
      return blocks
  }
}

function applyNested(agents: NestedAgent[], frame: StreamFrame): NestedAgent[] {
  const parentId = frame.parentToolUseId
  if (parentId === undefined || parentId === "") {
    if (frame.type === "tool.completed" && (frame.name === "agent" || frame.name === "task")) {
      return agents.map((agent) => agent.parentToolUseId === frame.id ? { ...agent,
        ...(frame.agentId === undefined ? {} : { agentId: frame.agentId }),
        ...(frame.status === "async_launched" ? {} : { status: frame.ok === false ? "failed" as const : "completed" as const }),
      } : agent)
    }
    if (frame.type === "agent.started") {
      return agents
    }
    if (frame.type === "agent.completed") {
      return agents.map((agent) =>
        agent.agentId === frame.agentId ? { ...agent, status: frame.status === "cancelled" ? "cancelled" : frame.ok === false ? "failed" : "completed" } : agent
      )
    }
    return agents
  }

  const existing = agents.find((agent) => agent.parentToolUseId === parentId)
  const current: NestedAgent = existing ?? {
    parentToolUseId: parentId,
    status: "running",
    blocks: [],
    inbox: [],
    ...(frame.agentId === undefined ? {} : { agentId: frame.agentId }),
    ...(frame.name === undefined ? {} : { name: frame.name }),
  }

  let next = current
  if (frame.type === "agent.message" && frame.body) {
    if (frame.deliveryId && current.inbox.some((item) => item.deliveryId === frame.deliveryId)) return agents
    next = {
      ...current,
      inbox: [
        ...current.inbox,
        {
          ...(frame.deliveryId === undefined ? {} : { deliveryId: frame.deliveryId }),
          body: frame.body,
          afterBlockCount: current.blocks.length,
          source: frame.source === "coordinator" ? "coordinator" : "peer",
          ...(frame.senderName === undefined ? {} : { senderName: frame.senderName }),
        },
      ],
    }
  } else if (frame.type === "agent.started") {
    next = {
      ...current,
      status: "running",
      ...(frame.agentId === undefined ? {} : { agentId: frame.agentId }),
      ...(frame.name === undefined ? {} : { name: frame.name }),
    }
  } else if (frame.type === "agent.completed") {
    next = { ...current, status: frame.status === "cancelled" ? "cancelled" : frame.ok === false ? "failed" : "completed" }
  } else if (
    frame.type === "tool.completed" &&
    frame.status !== "async_launched" && frame.id === parentId &&
    (frame.name === "agent" || frame.name === "task")
  ) {
    next = { ...current, status: frame.status === "cancelled" ? "cancelled" : frame.ok === false ? "failed" : "completed" }
  } else {
    next = { ...current, blocks: applyMainBlocks(current.blocks, frame) }
  }

  if (existing === undefined) {
    return [...agents, next]
  }
  return agents.map((agent) => (agent.parentToolUseId === parentId ? next : agent))
}

function withWorkflow(message: AgentThreadMessage, frame: StreamFrame): AgentThreadMessage {
  const id = frame.workflowToolUseId ?? frame.id ?? "workflow"
  const snapshot = workflowFromSnapshot(frame.workflow)
  const workflows = (message.workflows ?? []).filter((card) =>
    !snapshot?.taskId || card.taskId !== snapshot.taskId || card.workflowToolUseId === id)
  const index = workflows.findIndex((card) => card.workflowToolUseId === id)
  const current: WorkflowCard =
    index >= 0
      ? workflows[index]
      : { workflowToolUseId: id, status: "running", phases: [], agents: [] }

  let next = current
  if (snapshot) {
    next = snapshot
  } else if (frame.type === "workflow.started") {
    next = {
      ...current,
      status: "running",
      ...(frame.name === undefined ? {} : { name: frame.name }),
    }
  } else if (frame.type === "workflow.notification") {
    next = {
      ...current,
      status: isWorkflowStatus(frame.status) ? frame.status : current.status,
      ...(frame.summary === undefined ? {} : { summary: frame.summary }),
    }
  } else if (frame.type === "workflow.completed") {
    next = { ...current, status: isWorkflowStatus(frame.status) ? frame.status : "unknown" }
  }

  if (index >= 0) {
    workflows[index] = next
  } else {
    workflows.push(next)
  }
  return { ...message, workflows }
}

function syncTools(blocks: StreamBlock[], frame: StreamFrame): StreamBlock[] {
  const id = frame.id
  if (id === undefined) {
    return blocks
  }
  const kind = frame.type
  if (
    kind !== "tool.started" &&
    kind !== "tool.updated" &&
    kind !== "tool.running" &&
    kind !== "tool.progress" &&
    kind !== "tool.completed"
  ) {
    return blocks
  }

  const existingIndex = toolBlockIndex(blocks, frame, id)
  const existing = existingIndex >= 0 ? blocks[existingIndex] : undefined
  const base: Extract<StreamBlock, { type: "tool_use" }> =
    existing?.type === "tool_use"
      ? existing.id === id ? existing : { ...existing, id, blockId: frame.blockId ?? id }
      : {
          type: "tool_use",
          blockId: frame.blockId ?? id,
          index: frame.index ?? blocks.length,
          id,
          name: frame.name ?? "unknown",
          ...(frame.input === undefined ? {} : { input: frame.input }),
        }

  const nextInput = mergeToolInput(base.tool?.input ?? base.input, frame.input)
  const tool: ToolCard = {
    ...base.tool,
    id,
    name: frame.name ?? base.tool?.name ?? base.name,
    status:
      kind === "tool.completed"
        ? "completed"
        : kind === "tool.running" || kind === "tool.progress"
          ? "running"
          : "started",
    ...(nextInput === undefined ? {} : { input: nextInput }),
    ...(kind === "tool.completed" ? { ok: frame.ok !== false, output: frame.output ?? "", ...(frame.tokens === undefined ? {} : { tokens: frame.tokens }), ...(frame.durationMs === undefined ? {} : { durationMs: frame.durationMs }) } : {}),
    ...(frame.status === undefined ? {} : { launchStatus: frame.status }),
    ...(frame.agentId === undefined ? {} : { agentId: frame.agentId }),
    ...(frame.parentToolCallId === undefined ? {} : { parentToolCallId: frame.parentToolCallId }),
    ...(frame.resultContent === undefined ? {} : { resultContent: frame.resultContent }),
    ...(frame.structuredContent === undefined ? {} : { structuredContent: frame.structuredContent }),
    ...(frame.modelCalls === undefined ? {} : { modelCalls: frame.modelCalls }),
    ...(frame.artifacts === undefined ? {} : { artifacts: frame.artifacts }),
    ...(frame.nestedCallsComplete === undefined ? {} : { nestedCallsComplete: frame.nestedCallsComplete }),
  }

  const nextBlock: StreamBlock = {
    ...base,
    name: tool.name,
    tool,
    ...(nextInput === undefined ? {} : { input: nextInput }),
  }
  if (existingIndex < 0) {
    return [...blocks, withMergedIndex(blocks, nextBlock)]
  }
  const next = [...blocks]
  next[existingIndex] = nextBlock
  return next
}

// A provider can open a tool block before it knows the call's id. Until then
// the block is addressed by its position in the message. The first frame that
// carries the id claims that block, instead of adding a second card and
// leaving a nameless one behind. Mirrors the runner's apply-stream-frame.ts.
function toolBlockIndex(blocks: StreamBlock[], frame: StreamFrame, id: string): number {
  const known = blocks.findIndex((block) => block.type === "tool_use" && block.id === id)
  if (known >= 0 || frame.messageId === undefined || frame.index === undefined) return known
  const announced = `${frame.messageId}:${frame.index}`
  return blocks.findIndex((block) =>
    block.type === "tool_use" && block.tool === undefined && block.id === announced && block.blockId === announced)
}

function appendText(
  blocks: StreamBlock[],
  frame: StreamFrame,
  type: "text" | "thinking"
): StreamBlock[] {
  const text = frame.text ?? ""
  if (text === "") {
    return blocks
  }
  const id = blockIdOf(frame)
  const index = frame.index ?? 0
  const existing = blocks.find((block) => block.blockId === id && block.type === type)
  if (existing && existing.type === type) {
    return upsertBlock(blocks, { ...existing, text: existing.text + text })
  }
  return upsertBlock(blocks, { type, blockId: id, index, text })
}

function placeholderBlock(frame: StreamFrame): StreamBlock {
  const index = frame.index ?? 0
  const id = blockIdOf(frame)
  if (frame.kind === "thinking") {
    return { type: "thinking", blockId: id, index, text: "" }
  }
  if (frame.kind === "image") {
    return { type: "image", blockId: id, index }
  }
  if (frame.kind === "tool_use") {
    return {
      type: "tool_use",
      blockId: id,
      index,
      id: frame.id ?? id,
      name: frame.name ?? "unknown",
    }
  }
  return { type: "text", blockId: id, index, text: "" }
}

function snapshotBlocks(raw: unknown): StreamBlock[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const blocks: StreamBlock[] = []
  raw.forEach((item, index) => {
    if (typeof item !== "object" || item === null) {
      return
    }
    const block = item as Record<string, unknown>
    const type = block.type
    const blockId = typeof block.blockId === "string" ? block.blockId : `${index}`
    const blockIndex = typeof block.index === "number" ? block.index : index
    if (type === "text") {
      blocks.push({ type: "text", blockId, index: blockIndex, text: String(block.text ?? "") })
      return
    }
    if (type === "thinking") {
      blocks.push({
        type: "thinking",
        blockId,
        index: blockIndex,
        text: String(block.text ?? ""),
        ...optionalTime(block.startedAt, "startedAt"),
        ...optionalTime(block.durationMs, "durationMs"),
      })
      return
    }
    if (type === "image") {
      blocks.push({
        type: "image",
        blockId,
        index: blockIndex,
        ...(typeof block.mime === "string" ? { mime: block.mime } : {}),
        ...(typeof block.url === "string" ? { url: block.url } : {}),
        ...(typeof block.b64 === "string" ? { b64: block.b64 } : {}),
        ...(typeof block.alt === "string" ? { alt: block.alt } : {}),
      })
      return
    }
    if (type === "tool_use") {
      blocks.push({
        type: "tool_use",
        blockId,
        index: blockIndex,
        id: String(block.id ?? blockId),
        name: String(block.name ?? "unknown"),
        ...(block.input === undefined ? {} : { input: block.input }),
      })
      return
    }
    blocks.push({ type: "unknown", blockId, index: blockIndex, kind: String(type ?? "unknown") })
  })
  return blocks
}

// Claude JSONL often stores one content block per assistant line, then a new
// message id after each tool_result. Keep earlier messages as a prefix, place
// this snapshot's blocks after it in snapshot order, and keep a single thinking row.
function mergeSnapshot(existing: StreamBlock[], snapshot: StreamBlock[]): StreamBlock[] {
  const boundary = existing.map((block) => block.type).lastIndexOf("task_notification")
  if (boundary >= 0) {
    const prefix = existing.slice(0, boundary + 1)
    const suffix = mergeSnapshot(existing.slice(boundary + 1), snapshot)
    let index = Math.max(...prefix.map((block) => block.index)) + 1
    return [...prefix, ...suffix.map((block) => ({ ...block, index: index++ }))]
  }
  const existingThinking = existing.find(
    (block): block is Extract<StreamBlock, { type: "thinking" }> =>
      block.type === "thinking"
  )
  const incoming: StreamBlock[] = []
  for (const block of snapshot) {
    if (block.type === "thinking") {
      if (block.text.trim() === "") {
        continue
      }
      if (existingThinking !== undefined && existingThinking.text.trim() !== "") {
        continue
      }
      incoming.push(block)
      continue
    }
    if (block.type === "text" && block.text === "") {
      continue
    }
    incoming.push(alignSnapshotText(existing, block))
  }

  const incomingIds = new Set(incoming.map(snapshotIdentity))
  const prefix = existing.filter(
    (block) => !incomingIds.has(snapshotIdentity(block))
  )
  let nextIndex =
    prefix.length === 0 ? 0 : Math.max(...prefix.map((block) => block.index)) + 1
  const suffix = incoming.map((block) => {
    const previous = existing.find(
      (item) => snapshotIdentity(item) === snapshotIdentity(block)
    )
    const merged =
      previous === undefined ? block : mergeSnapshotBlock(previous, block)
    const indexed = { ...merged, index: nextIndex }
    nextIndex += 1
    return indexed
  })
  return [...prefix, ...suffix]
}

function snapshotIdentity(block: StreamBlock): string {
  if (block.type === "tool_use") {
    return `tool:${block.id}`
  }
  if (block.type === "thinking") {
    return "thinking"
  }
  return `block:${block.blockId}`
}

function alignSnapshotText(existing: StreamBlock[], block: StreamBlock): StreamBlock {
  if (block.type !== "text" || block.text.trim() === "") {
    return block
  }
  const match = existing.find(
    (item) =>
      item.type === "text" &&
      item.index === block.index &&
      item.text === block.text
  )
  if (match === undefined) {
    return block
  }
  return { ...block, blockId: match.blockId }
}

function mergeSnapshotBlock(previous: StreamBlock, incoming: StreamBlock): StreamBlock {
  if (previous.type === "tool_use" && incoming.type === "tool_use") {
    const input = mergeToolInput(
      previous.tool?.input ?? previous.input,
      incoming.input ?? incoming.tool?.input
    )
    const tool =
      previous.tool === undefined
        ? incoming.tool
        : {
            ...previous.tool,
            ...(incoming.tool ?? {}),
            ...(input === undefined ? {} : { input }),
          }
    return {
      ...incoming,
      ...(tool === undefined ? {} : { tool }),
      ...(input === undefined ? {} : { input }),
    }
  }
  if (previous.type === "thinking" && incoming.type === "thinking") {
    return withThinkingTimes(incoming, previous)
  }
  return incoming
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUsefulInput(input: unknown): boolean {
  if (input === undefined || input === null) {
    return false
  }
  if (Array.isArray(input)) {
    return input.length > 0
  }
  if (isPlainObject(input)) {
    return Object.keys(input).length > 0
  }
  return true
}

function mergeToolInput(previous: unknown, incoming: unknown): unknown {
  if (!isUsefulInput(incoming)) {
    return isUsefulInput(previous) ? previous : (incoming ?? previous)
  }
  if (isPlainObject(previous) && isPlainObject(incoming)) {
    return { ...previous, ...incoming }
  }
  return incoming
}

function extractJsonStringField(raw: string, field: string): string | undefined {
  const match = new RegExp(`"${field}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)`).exec(raw)
  if (match?.[1] === undefined || match[1] === "") {
    return undefined
  }
  try {
    return JSON.parse(`"${match[1]}"`) as string
  } catch {
    return match[1]
  }
}

function extractPartialToolInput(raw: string): Record<string, unknown> | undefined {
  const input: Record<string, unknown> = {}
  for (const field of [
    "command",
    "description",
    "file_path",
    "path",
    "content",
    "contents",
    "old_string",
    "new_string",
    "source",
  ] as const) {
    const value = extractJsonStringField(raw, field)
    if (value !== undefined) {
      input[field] = value
    }
  }
  return isUsefulInput(input) ? input : undefined
}

function parseToolInputJson(raw: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === "") {
    return undefined
  }
  // Called for every streamed chunk. An object that has not been closed yet
  // cannot parse, so the attempt over the whole buffer is skipped until it has.
  if (trimmed.startsWith("{") && !trimmed.endsWith("}")) {
    return extractPartialToolInput(trimmed)
  }
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return extractPartialToolInput(trimmed)
  }
}

function applyToolInputDelta(blocks: StreamBlock[], frame: StreamFrame): StreamBlock[] {
  const chunk = frame.chunk ?? ""
  if (chunk === "") {
    return blocks
  }
  const index = blocks.findIndex(
    (block) =>
      block.type === "tool_use" &&
      ((frame.id !== undefined && block.id === frame.id) ||
        (frame.blockId !== undefined && block.blockId === frame.blockId))
  )
  if (index < 0) {
    return blocks
  }
  const current = blocks[index]
  if (current?.type !== "tool_use") {
    return blocks
  }
  const nextRaw = `${current.tool?.inputRaw ?? ""}${chunk}`
  const nextInput = mergeToolInput(
    current.tool?.input ?? current.input,
    parseToolInputJson(nextRaw)
  )
  const tool: ToolCard = {
    id: current.id,
    name: current.tool?.name ?? current.name,
    status: current.tool?.status ?? "started",
    ...current.tool,
    ...(nextInput === undefined ? {} : { input: nextInput }),
    inputRaw: nextRaw,
  }
  const next = [...blocks]
  next[index] = {
    ...current,
    tool,
    ...(nextInput === undefined ? {} : { input: nextInput }),
  }
  return next
}

function withMergedIndex(existing: StreamBlock[], block: StreamBlock): StreamBlock {
  const taken = existing.some(
    (item) => item.index === block.index && item.blockId !== block.blockId
  )
  if (!taken) {
    return block
  }
  const nextIndex =
    existing.length === 0 ? 0 : Math.max(...existing.map((item) => item.index)) + 1
  return { ...block, index: nextIndex }
}

function withThinkingTimes(
  block: Extract<StreamBlock, { type: "thinking" }>,
  previous: Extract<StreamBlock, { type: "thinking" }> | undefined
): StreamBlock {
  if (previous === undefined) {
    return block
  }
  return {
    ...block,
    ...(block.startedAt === undefined && previous.startedAt !== undefined
      ? { startedAt: previous.startedAt }
      : {}),
    ...(block.durationMs === undefined && previous.durationMs !== undefined
      ? { durationMs: previous.durationMs }
      : {}),
  }
}

function optionalTime(
  value: unknown,
  key: "startedAt" | "durationMs"
): { startedAt: number } | { durationMs: number } | Record<string, never> {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return {}
  }
  return { [key]: value } as { startedAt: number } | { durationMs: number }
}

function upsertBlock(blocks: StreamBlock[], next: StreamBlock): StreamBlock[] {
  const index = blocks.findIndex((block) => block.blockId === next.blockId)
  if (index < 0) {
    return [...blocks, withMergedIndex(blocks, next)].sort(
      (left, right) => left.index - right.index
    )
  }
  const copy = [...blocks]
  copy[index] = next
  return copy.sort((left, right) => left.index - right.index)
}

function blockIdOf(frame: StreamFrame): string {
  return frame.blockId ?? `${frame.messageId ?? "msg"}:${frame.index ?? 0}`
}
