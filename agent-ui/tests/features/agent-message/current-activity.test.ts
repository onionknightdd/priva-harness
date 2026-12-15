import assert from "node:assert/strict"
import { test } from "node:test"
import type { AgentThreadMessage, StreamBlock, ToolCard } from "../../../src/features/agent-message/agent-message-data.ts"
import { commandActivity } from "../../../src/features/agent-message/command-activity.ts"
import { currentActivity, toolActivity } from "../../../src/features/agent-message/current-activity.ts"
import { applyThreadStreamFrame } from "../../../src/features/agent-message/run-stream-reducer.ts"
import { groupThreadTurns, turnStickyParts } from "../../../src/features/agent-message/thread-turns.ts"

const message: AgentThreadMessage = {
  id: "run", role: "assistant", status: "streaming", content: "", createdAt: "2026-12-14T03:00:00.000Z",
}

function call(name: string, tool?: Partial<ToolCard>): Extract<StreamBlock, { type: "tool_use" }> {
  return { type: "tool_use", blockId: name, id: name, index: 0, name, tool: { id: name, name, status: "running", ...tool } }
}

test("command presets use the executable and explicit subcommand, never a substring", () => {
  for (const [source, action] of Object.entries({
    "ls -la": "list", tree: "list", "fd main": "find", "rg --files src": "find",
    'rg "npm test" src': "search", "git grep build": "search", "head -20 README.md": "read",
    "curl example.test": "request", "npm ci": "install", "pnpm install": "install",
    "npm run lint": "lint", "npx eslint .": "lint", "tsc --noEmit": "types",
    "npm run typecheck": "types", "prettier --check .": "checkFormat", "prettier --write .": "format",
    "npm run test": "test", "TMPDIR=/tmp npm test": "test", "cd agent-ui && npx vitest run": "test",
    "pytest": "test", "pnpm exec playwright test": "e2e", "vite build": "build", "npm run dev": "dev",
    "git -C src status": "gitStatus", "git diff -- tests/": "diff", "git log": "history", "git log -n 5": "history", "git add .": "stage",
    "git commit -m 'test'": "commit", "git fetch": "fetch", "git pull": "pull", "git push": "push",
  })) assert.equal(commandActivity(source), action, source)

  for (const command of [
    "echo 'git push'", "git push --dry-run", "git push -n", "git commit --help", "git help push",
    "npm run build && npm test", "git status | cat", "tsc", "node scripts/check.js", "npm run test-report", "npm run build -- --dry-run",
    "npm run constructor", "git __proto__", "npm run $ACTION", "echo test\nnpm test",
  ]) assert.equal(commandActivity(command), "command", command)
  assert.equal(toolActivity(call("Bash", { input: { command: "npm test" } })), "test")
  assert.equal(toolActivity(call("Bash", { input: { description: "npm test" } })), "command")
})

test("recognized tools, including product MCP names, describe the specific operation", () => {
  for (const [name, action] of Object.entries({
    Read: "read", Write: "write", MultiEdit: "edit", Skill: "skill", Glob: "find", Grep: "search",
    WebSearch: "webSearch", WebFetch: "webRead", mcp__node_repl__js: "script", mcp__cua_repl__js: "desktop",
    "mcp__chrome-devtools__click": "browser", mcp__example__unknown: "external",
    image_read: "imageRead", mcp__media__image_gen: "imageGen", image_edit: "imageEdit",
    whiteboard_read: "boardRead", whiteboard_write: "boardWrite", canvas: "canvas", visualize: "visualize",
    openmotion_edit_project: "videoEdit", mcp__openmotion__openmotion_open_preview: "videoPreview",
    openmotion_export_request: "videoExport", creativity_3d_inspect_scene: "inspect3d",
    mcp__creativity_3d__creativity_3d_render_scene: "render3d", creativity_3d_export_asset: "export3d",
    Agent: "agent", Workflow: "workflow", unknown: "working",
  })) assert.equal(toolActivity(call(name)), action, name)
})

test("only foreground calls contribute to the action or parallel count", () => {
  const ignored = [
    call("Write", { status: "completed" }), call("Read", { parentToolCallId: "agent" }),
    call("TaskCreate"), call("StructuredOutput"),
    call("Bash", { launchStatus: "async_launched" }),
  ]
  const activity = (...blocks: StreamBlock[]) => currentActivity({ ...message, blocks: [...ignored, ...blocks] })
  assert.deepEqual(activity(), { action: "working" })
  assert.deepEqual(activity(call("Edit")), { action: "edit" })
  assert.deepEqual(activity(call("Read"), call("Read"), call("Read")), { action: "read" })
  assert.deepEqual(activity(call("Read"), call("Edit"), call("Bash")), { action: "parallel", count: 3 })
  assert.equal(activity({ type: "thinking", index: 1, blockId: "b", text: "..." }).action, "thinking")
  assert.equal(activity({ type: "text", index: 2, blockId: "c", text: "OK" }).action, "reply")
  assert.equal(activity({ type: "compact", index: 3, blockId: "d", compact: { phase: "compacting" } }).action, "compacting")
  assert.equal(currentActivity({ ...message, stopping: true, blocks: [call("Bash")] }).action, "stopping")
})

test("background work cannot reclaim the foreground when the main agent resumes", () => {
  const nestedAgents = [{ parentToolUseId: "Agent", status: "running" as const, blocks: [], inbox: [] }]
  const workflows = [{ workflowToolUseId: "Workflow", status: "running" as const, phases: [], agents: [] }]
  assert.equal(currentActivity({ ...message, nestedAgents }).action, "agent")
  assert.equal(currentActivity({ ...message, workflows }).action, "workflow")
  assert.equal(currentActivity({ ...message, nestedAgents, workflows, blocks: [
    call("Agent", { launchStatus: "async_launched" }),
    call("Workflow", { launchStatus: "async_launched" }),
  ] }).action, "working")
  assert.equal(currentActivity({ ...message, nestedAgents, blocks: [call("Edit")] }).action, "edit")
})

test("a queued message has no sticky clock until acknowledged and keeps its own start time", () => {
  const queued: AgentThreadMessage = { ...message, id: "next", status: "queued", queueBehavior: "steer" }
  const before = [message, { ...message, id: "user", role: "user" as const, content: "next", status: "complete" as const }, queued]
  assert.deepEqual(groupThreadTurns(before).map((turn) => turnStickyParts(turn).working?.id), ["run", undefined])
  const stopped = applyThreadStreamFrame(before, "run", { type: "run.aborted" })
  assert.equal(stopped[0].aborted, true)
  const ts = Date.parse(message.createdAt) + 12_000
  const started = applyThreadStreamFrame(stopped, "next", { type: "run.started", ts })
  assert.equal(started[2].status, "streaming")
  assert.equal(Date.parse(started[2].createdAt), ts)
  assert.equal(started[2].queueBehavior, undefined)
  assert.deepEqual(groupThreadTurns(started).map((turn) => turnStickyParts(turn).working?.id), [undefined, "next"])
  assert.equal(applyThreadStreamFrame(started, "next", { type: "run.started", ts: ts + 4_000 })[2].createdAt, started[2].createdAt)
})
