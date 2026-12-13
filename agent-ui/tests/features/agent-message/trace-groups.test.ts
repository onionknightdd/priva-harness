import { test } from "node:test"
import assert from "node:assert/strict"
import type { AgentThreadMessage, StreamBlock } from "../../../src/features/agent-message/agent-message-data"
import { assistantPieces } from "../../../src/features/agent-message/assistant-pieces"
import { fileReadKind, fileReadView } from "../../../src/features/agent-message/file-read-view"
import { groupTraceBlocks, type TraceTool } from "../../../src/features/agent-message/trace-groups"
import { groupThreadTurns, turnStickyParts } from "../../../src/features/agent-message/thread-turns"
import { threadMessagesFromApi } from "../../../src/features/chat-session/session-thread-messages"

const user: AgentThreadMessage = { role: "user", id: "user", createdAt: "2026-12-01T00:00:00Z", status: "complete", content: "Check" }
const assistant: AgentThreadMessage = { ...user, id: "a1", role: "assistant", content: "" }
const marker: AgentThreadMessage = { ...user, id: "compact:session:6", content: "/compact", compact: { phase: "compacted", summary: "OK" } }

function tool(index: number, name: string, path?: string): TraceTool {
  const id = `tool-${index}`
  return { type: "tool_use", blockId: id, id, name, index, input: path ? { path } : undefined }
}

function text(index: number, value: string): StreamBlock {
  return { type: "text", text: value, index, blockId: `text-${index}` }
}

function rows(blocks: StreamBlock[]) {
  return groupTraceBlocks(blocks).map((entry) => {
    if (entry.kind === "item") return entry.block.type === "tool_use" ? entry.block.name : entry.block.type
    return entry.kind === "delivery" ? "delivery" : [entry.kind, ...entry.tools.map((item) => item.name)]
  })
}

test("only adjacent basic tools share a group, including MCP and plain skill file reads", () => {
  const blocks = [tool(0, "Skill"), tool(1, "Skill"), tool(2, "Read", "/skills/foo/SKILL.md"),
    tool(3, "Bash"), tool(4, "mcp__github__list_issues"), text(5, "Next"), tool(6, "Write"),
    { type: "thinking" as const, text: "check", blockId: "t", index: 7 }, tool(8, "Edit")]
  assert.deepEqual(rows(blocks), ["Skill", "Skill", ["tools", "Read", "Bash", "mcp__github__list_issues"], "text", ["tools", "Write"], "thinking", ["tools", "Edit"]])
})

test("image reads form ordered strips across providers and repeated paths, never across text or image generation", () => {
  const read = tool(7, "read")
  read.tool = { id: read.id, name: "read", status: "completed", output: '{"$read":"image","b64":"eA=="}' }
  assert.deepEqual(rows([tool(0, "Read", "img.PNG"), tool(1, "image_read"), tool(2, "mcp__media__image_read"),
    tool(3, "Read", "img.PNG"), text(4, "Next"), tool(5, "image_gen"), tool(6, "image_edit"), read, tool(8, "read", "notes.md")]),
    [["images", "Read", "image_read", "mcp__media__image_read", "Read"], "text", "image_gen", "image_edit", ["images", "read"], ["tools", "read"]])
})

test("image details reuse a parsed Read until its output changes", () => {
  const read = tool(0, "Read")
  const card = { id: read.id, name: read.name, status: "completed" as const, output: '{"$read":"image","b64":"eA=="}' }
  read.tool = card
  const image = fileReadView(card)
  assert.deepEqual(image, { kind: "image", src: "data:image/png;base64,eA==" })
  assert.deepEqual(rows([read]), [["images", "Read"]])
  assert.equal(fileReadView(card), image)
  card.output = '{"$read":"image","mime":"image/jpeg","b64":"eQ=="}'
  assert.deepEqual(fileReadView(card), { kind: "image", src: "data:image/jpeg;base64,eQ==" })
  card.output = '{"$read":"text","content":"Hello","startLine":3}'
  assert.deepEqual(fileReadView(card), { kind: "text", content: "Hello", startLine: 3 })
  assert.deepEqual(rows([read]), [["tools", "Read"]])
})

test("grouping skips text decoding, details decode once and a replacement output is reclassified", (context) => {
  const read = tool(0, "Read", "example")
  const output = JSON.stringify({ $read: "text", content: 'large file "$read" image', startLine: 7 })
  const card = { id: read.id, name: read.name, status: "completed" as const, output }
  read.tool = card
  const parse = context.mock.method(JSON, "parse")
  const decodes = () => parse.mock.calls.filter(call => call.arguments[0] === output).length
  assert.deepEqual(rows([read]), [["tools", "Read"]])
  assert.equal(decodes(), 0)
  const detail = fileReadView(card)
  assert.deepEqual(detail, { kind: "text", content: 'large file "$read" image', startLine: 7 })
  assert.equal(fileReadView(card), detail)
  assert.equal(decodes(), 1)
  card.output = '{"b64":"eA==","$read":"image"}'
  assert.deepEqual(rows([read]), [["images", "Read"]])
  card.output = 'raw text with "$read"'
  assert.deepEqual(rows([read]), [["tools", "Read"]])
  assert.deepEqual(fileReadView(card), { kind: "text", content: card.output, startLine: 1 })
  for (const empty of ["", "  \n ", '{"$read":"image","b64":""}']) {
    card.output = empty
    assert.equal(fileReadKind(card), undefined)
    assert.equal(fileReadView(card), undefined)
  }
})

test("special displays are independent, hidden tools do not break visible runs", () => {
  const tools = ["Agent", "Task", "Workflow", "Canvas", "visualize", "mcp__openmotion__openmotion_open_preview", "whiteboard_read", "AskUserQuestion"]
  assert.deepEqual(rows(tools.map((name, i) => tool(i, name))), tools)
  assert.deepEqual(rows([tool(0, "Bash"), tool(1, "StructuredOutput"), tool(2, "TaskUpdate"), tool(3, "Read")]), [["tools", "Bash", "Read"]])
})

test("HTTP history retains Codemode nesting", () => {
  const child = tool(1, "Bash")
  child.tool = { id: child.id, name: child.name, status: "completed", parentToolCallId: "tool-0" }
  const [reply] = threadMessagesFromApi([{ ...assistant, blocks: [tool(0, "codemode"), child, tool(2, "Read")] }])
  assert.deepEqual(rows(reply.blocks!), ["codemode", ["tools", "Read"]])
})

test("subagent inbox deliveries split tool runs at their original block offsets", () => {
  const list = groupTraceBlocks([tool(0, "Read"), tool(1, "Bash"), tool(2, "Write")], [
    { afterBlockCount: 1, source: "peer", body: "hello" }, { source: "coordinator", body: "end" },
  ])
  assert.deepEqual(list.map((row) => row.kind), ["tools", "delivery", "tools", "delivery"])
})

test("every adjacent text block remains a separate item and only the final text is the answer", () => {
  const blocks = [tool(0, "Read"), text(1, "Step 1"), text(2, "Step 2"), text(3, "Done")]
  assert.deepEqual(assistantPieces({ ...assistant, blocks }), [
    { kind: "process", blocks: blocks.slice(0, 3) }, { kind: "answer", text: "Done" },
  ])
})

test("automatic compact stays inside one trace and preserves the real fork target and time origin", () => {
  const before = { ...assistant, blocks: [tool(0, "Bash"), text(1, "Before")] }
  const after = { ...assistant, id: "a2", transcriptUuid: "last", createdAt: "2026-12-01T00:01:00Z",
    status: "streaming" as const, blocks: [tool(0, "Edit"), text(1, "After")] }
  const turns = groupThreadTurns([user, before, marker, after])
  assert.equal(turns.length, 1)
  assert.equal(turns[0].replies.length, 1)
  const { working } = turnStickyParts(turns[0])
  assert.equal(working?.createdAt, before.createdAt)
  assert.equal(working?.transcriptUuid, "last")
  assert.deepEqual(rows(working!.blocks!), [["tools", "Bash"], "text", "compact", ["tools", "Edit"], "text"])
  assert.equal(working?.content, "After")
  assert.deepEqual(before.blocks.map((b) => b.index), [0, 1])
  assert.equal(groupThreadTurns([user, before, { ...marker, id: "manual:user" }, after]).length, 2)
})
