import assert from "node:assert/strict"
import { after, test } from "node:test"

import {
  deleteMemoryFile,
  fetchMemoryDetail,
  fetchMemoryList,
  findMemoryLinkTarget,
  formatMemoryBytes,
  memoryAgentName,
  memoryDisplayName,
  organizeMemoryList,
  saveMemoryFile,
  stripMarkdownFrontmatter,
  toggleAutoMemory,
  utf8ByteLength,
  type MemoryFile,
  type MemoryList,
} from "../../../src/features/resources/agent-resource-api.ts"
import { ResourceRequestError, type ResourceSource } from "../../../src/features/resources/resource-api.ts"

const originalFetch = globalThis.fetch
after(() => { globalThis.fetch = originalFetch })

const makeSource = (overrides: Partial<ResourceSource>): ResourceSource => ({
  id: "src-1",
  harness: "claude",
  scope: "project",
  origin: "directory",
  label: "project · AGENTS.md",
  path: "/work/app/AGENTS.md",
  cwd: "/work/app",
  writable: true,
  canAdd: false,
  level: "project",
  ...overrides,
})

const makeItem = (overrides: Partial<MemoryFile>): MemoryFile => ({
  id: "item-1",
  sourceId: "src-1",
  name: "AGENTS.md",
  path: "/work/app/AGENTS.md",
  kind: "instruction",
  exists: true,
  canDelete: false,
  size: 120,
  enabled: true,
  ...overrides,
})

test("memoryDisplayName resolves project-relative, global rules, and directory-relative paths", () => {
  const projectSource = makeSource({ cwd: "/work/app", path: "/work/app/.claude/rules/testing/vitest.md" })
  assert.equal(
    memoryDisplayName(makeItem({ name: "vitest.md", path: "/work/app/.claude/rules/testing/vitest.md" }), projectSource),
    ".claude/rules/testing/vitest.md",
  )

  const globalRuleSource = makeSource({ scope: "global", cwd: null, level: "user", path: "/home/u/.claude/rules/style/ts.md" })
  assert.equal(
    memoryDisplayName(makeItem({ name: "ts.md", path: "/home/u/.claude/rules/style/ts.md" }), globalRuleSource),
    "rules/style/ts.md",
  )

  const autoSource = makeSource({ path: "/home/u/.claude/projects/app/memory", label: "Auto memory · app" })
  assert.equal(
    memoryDisplayName(makeItem({ kind: "auto", name: "api.md", path: "/home/u/.claude/projects/app/memory/topics/api.md" }), autoSource),
    "topics/api.md",
  )

  assert.equal(memoryAgentName(makeSource({ label: "Agent memory · reviewer · project" })), "reviewer")
  assert.equal(memoryAgentName(makeSource({ label: "Auto memory · app" })), null)
})

test("formatMemoryBytes and utf8ByteLength measure multibyte text accurately", () => {
  assert.equal(formatMemoryBytes(0), "0 B")
  assert.equal(formatMemoryBytes(512), "512 B")
  assert.equal(formatMemoryBytes(1536), "1.5 KB")
  assert.equal(formatMemoryBytes(12 * 1024), "12 KB")
  assert.equal(formatMemoryBytes(1024 * 1024), "1.00 MB")
  assert.equal(utf8ByteLength("记忆"), 6)
})

test("stripMarkdownFrontmatter removes leading YAML frontmatter without eating horizontal rules", () => {
  const withFrontmatter = "---\nname: sample\ndescription: \"test\"\nmetadata:\n  type: project\n---\n\nBody paragraph."
  assert.equal(stripMarkdownFrontmatter(withFrontmatter), "\nBody paragraph.")
  assert.equal(stripMarkdownFrontmatter("﻿---\r\npaths:\r\n  - src/**\r\n---\r\nRule body"), "Rule body")
  const horizontalRules = "---\n\n# Heading\n\n---\n\nAfter rule."
  assert.equal(stripMarkdownFrontmatter(horizontalRules), horizontalRules)
  assert.equal(stripMarkdownFrontmatter("# Plain markdown\n\n---\n\nSection"), "# Plain markdown\n\n---\n\nSection")
})

test("organizeMemoryList separates global, project, auto memory, agent memory, and ancestor sections with search filtering", () => {
  const globalSrc = makeSource({ id: "g-1", scope: "global", cwd: null, level: "user", label: "user · CLAUDE.md", path: "/home/u/.claude/CLAUDE.md" })
  const managedSrc = makeSource({ id: "g-2", scope: "global", cwd: null, level: "managed", writable: false, label: "managed · CLAUDE.md", path: "/etc/claude-code/CLAUDE.md" })
  const globalAgentSrc = makeSource({ id: "g-agent", scope: "global", cwd: null, level: "user", label: "Agent memory · researcher · user", path: "/home/u/.claude/agent-memory/researcher" })
  const projectSrc = makeSource({ id: "p-1", scope: "project", cwd: "/work/app", level: "project", label: "project · AGENTS.md", path: "/work/app/AGENTS.md" })
  const localSrc = makeSource({ id: "p-local", scope: "local", cwd: "/work/app", level: "local", label: "local · CLAUDE.local.md", path: "/work/app/CLAUDE.local.md" })
  const autoSrc = makeSource({ id: "p-auto", scope: "project", cwd: "/work/app", level: "project", label: "Auto memory · app", path: "/home/u/.claude/projects/app/memory" })
  const autoOtherSrc = makeSource({ id: "other-auto", scope: "project", cwd: "/work/other", level: "project", label: "Auto memory · other", path: "/home/u/.claude/projects/other/memory" })
  const projectAgentSrc = makeSource({ id: "p-agent", scope: "project", cwd: "/work/app", level: "project", label: "Agent memory · reviewer · project", path: "/work/app/.claude/agent-memory/reviewer" })
  const ancestorSrc = makeSource({ id: "anc-1", scope: "project", cwd: "/work", level: "ancestor", label: "ancestor · CLAUDE.md", path: "/work/CLAUDE.md" })

  const list: MemoryList = {
    projects: ["/work/app", "/work/other"],
    diagnostics: [],
    autoMemory: [
      { sourceId: "p-auto", cwd: "/work/app", path: autoSrc.path, enabled: true, canToggle: true, settingsPath: "/work/app/.claude/settings.local.json", reason: null },
      { sourceId: "other-auto", cwd: "/work/other", path: autoOtherSrc.path, enabled: false, canToggle: false, settingsPath: "/work/other/.claude/settings.local.json", reason: "CLAUDE_CODE_DISABLE_AUTO_MEMORY controls this setting" },
    ],
    groups: [
      { source: globalSrc, items: [makeItem({ id: "i-g1", sourceId: "g-1", name: "CLAUDE.md", path: globalSrc.path })] },
      { source: managedSrc, items: [makeItem({ id: "i-g2", sourceId: "g-2", name: "CLAUDE.md", path: managedSrc.path })] },
      { source: globalAgentSrc, items: [] },
      { source: projectSrc, items: [makeItem({ id: "i-p1", sourceId: "p-1", path: projectSrc.path })] },
      { source: localSrc, items: [makeItem({ id: "i-pl", sourceId: "p-local", name: "CLAUDE.local.md", path: localSrc.path })] },
      { source: autoSrc, items: [makeItem({ id: "i-auto", sourceId: "p-auto", kind: "auto", name: "MEMORY.md", path: `${autoSrc.path}/MEMORY.md`, canDelete: true })] },
      { source: autoOtherSrc, items: [] },
      { source: projectAgentSrc, items: [makeItem({ id: "i-pa", sourceId: "p-agent", kind: "agent", name: "notes.md", path: `${projectAgentSrc.path}/notes.md`, canDelete: true })] },
      { source: ancestorSrc, items: [makeItem({ id: "i-anc", sourceId: "anc-1", name: "CLAUDE.md", path: ancestorSrc.path })] },
    ],
  }

  const all = organizeMemoryList(list, "")
  assert.equal(all.hasMatches, true)
  assert.equal(all.global.instructions.length, 2)
  assert.equal(all.global.agents.length, 1)
  assert.equal(all.global.agents[0]?.agentName, "researcher")
  assert.deepEqual(all.projects.map((p) => p.cwd), ["/work/app", "/work/other"])
  assert.equal(all.projects[0]?.instructions.length, 2)
  assert.equal(all.projects[0]?.autoMemory?.items.length, 1)
  assert.equal(all.projects[0]?.agents[0]?.agentName, "reviewer")
  assert.equal(all.projects[1]?.autoMemory?.items.length, 0)
  assert.equal(all.ancestors.length, 1)
  assert.equal(all.ancestors[0]?.cwd, "/work")

  const byInstruction = organizeMemoryList(list, "AGENTS.md")
  assert.deepEqual(byInstruction.projects[0]?.instructions.map((entry) => entry.displayName), ["AGENTS.md"])
  assert.equal(byInstruction.global.instructions.length, 0)

  const byFile = organizeMemoryList(list, "MEMORY.md")
  assert.equal(byFile.global.instructions.length, 0)
  assert.equal(byFile.projects.length, 1)
  assert.equal(byFile.projects[0]?.instructions.length, 0)
  assert.equal(byFile.projects[0]?.autoMemory?.items[0]?.item.id, "i-auto")
  assert.equal(byFile.ancestors.length, 0)

  const byAgent = organizeMemoryList(list, "researcher")
  assert.equal(byAgent.global.agents.length, 1)
  assert.equal(byAgent.projects.length, 0)

  const byMissing = organizeMemoryList(list, "does-not-exist")
  assert.equal(byMissing.hasMatches, false)
  assert.equal(byMissing.projects.length, 0)
})

test("findMemoryLinkTarget resolves relative memory links and prefers the same source across shared worktrees", () => {
  const autoDir = "/home/u/.claude/projects/repo/memory"
  const mainAuto = makeSource({ id: "auto-main", cwd: "/work/repo", path: autoDir, label: "Auto memory · repo" })
  const wtAuto = makeSource({ id: "auto-wt", cwd: "/work/repo/.claude/worktrees/wt", path: autoDir, label: "Auto memory · wt" })
  const projInst = makeSource({ id: "proj-inst", cwd: "/work/repo", path: "/work/repo/AGENTS.md", label: "project · AGENTS.md" })
  const projRule = makeSource({ id: "proj-rule", cwd: "/work/repo", path: "/work/repo/.claude/rules/testing.md", label: "project · testing.md" })

  const mainIndex = makeItem({ id: "m-index", sourceId: "auto-main", kind: "auto", name: "MEMORY.md", path: `${autoDir}/MEMORY.md` })
  const mainTopic = makeItem({ id: "m-topic", sourceId: "auto-main", kind: "auto", name: "flaky.md", path: `${autoDir}/flaky.md` })
  const wtIndex = makeItem({ id: "wt-index", sourceId: "auto-wt", kind: "auto", name: "MEMORY.md", path: `${autoDir}/MEMORY.md` })
  const wtTopic = makeItem({ id: "wt-topic", sourceId: "auto-wt", kind: "auto", name: "flaky.md", path: `${autoDir}/flaky.md` })
  const agents = makeItem({ id: "p-agents", sourceId: "proj-inst", kind: "instruction", name: "AGENTS.md", path: "/work/repo/AGENTS.md" })
  const rule = makeItem({ id: "p-rule", sourceId: "proj-rule", kind: "instruction", name: "testing.md", path: "/work/repo/.claude/rules/testing.md" })

  const list: MemoryList = {
    projects: ["/work/repo", "/work/repo/.claude/worktrees/wt"],
    diagnostics: [],
    autoMemory: [],
    groups: [
      { source: mainAuto, items: [mainIndex, mainTopic] },
      { source: wtAuto, items: [wtIndex, wtTopic] },
      { source: projInst, items: [agents] },
      { source: projRule, items: [rule] },
    ],
  }

  // Same-source preference keeps navigation within the worktree's auto-memory group
  assert.equal(findMemoryLinkTarget(list, { ...wtIndex, source: wtAuto }, "flaky.md")?.id, "wt-topic")
  assert.equal(findMemoryLinkTarget(list, { ...mainIndex, source: mainAuto }, "./flaky.md#details")?.id, "m-topic")
  // Self-link returns null even when another project shares the same auto-memory file path
  assert.equal(findMemoryLinkTarget(list, { ...wtIndex, source: wtAuto }, "MEMORY.md"), null)
  // Instruction linking to a project rule file resolves across sources in the same project
  assert.equal(findMemoryLinkTarget(list, { ...agents, source: projInst }, ".claude/rules/testing.md")?.id, "p-rule")
  // Unlisted relative paths and external URLs return null
  assert.equal(findMemoryLinkTarget(list, { ...agents, source: projInst }, "docs/front-end-desgin.md"), null)
  assert.equal(findMemoryLinkTarget(list, { ...agents, source: projInst }, "https://example.com"), null)
})

test("memory API helpers send scoped requests and propagate HTTP conflict status", async () => {
  const calls: { url: string; method: string; body?: unknown }[] = []
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (method === "PATCH") return Response.json({ detail: "The file changed on disk." }, { status: 409 })
    if (method === "DELETE") return new Response(null, { status: 204 })
    return Response.json({ ok: true })
  }

  await fetchMemoryList({ harness: "pi" })
  await fetchMemoryDetail({ harness: "claude" }, "abc123")
  await assert.rejects(
    saveMemoryFile({ harness: "claude" }, "abc123", "# Hi", "rev1"),
    (error: unknown) => error instanceof ResourceRequestError && error.status === 409,
  )
  await deleteMemoryFile({ harness: "claude" }, "abc123", "rev1")
  await toggleAutoMemory({ harness: "pi", cwd: "/work/app" }, false)

  assert.deepEqual(calls, [
    { url: "/api/sandbox/resource/memory?harness=pi", method: "GET", body: undefined },
    { url: "/api/sandbox/resource/memory/abc123?harness=claude", method: "GET", body: undefined },
    { url: "/api/sandbox/resource/memory/abc123?harness=claude", method: "PATCH", body: { content: "# Hi", revision: "rev1" } },
    { url: "/api/sandbox/resource/memory/abc123?harness=claude", method: "DELETE", body: { revision: "rev1" } },
    { url: "/api/sandbox/resource/memory/auto/enabled?harness=pi&cwd=%2Fwork%2Fapp", method: "PUT", body: { enabled: false } },
  ])
})
