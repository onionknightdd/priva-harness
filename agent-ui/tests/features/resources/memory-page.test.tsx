import assert from "node:assert/strict"
import { after, test } from "node:test"
import { registerHooks } from "node:module"

import type { AutoMemoryProject, MemoryDetail, MemoryFile, MemoryList } from "../../../src/features/resources/agent-resource-api.ts"
import type { ResourceSource } from "../../../src/features/resources/resource-api.ts"
import { act, button, click, React, render, type } from "./resource-test-dom.tsx"

const hooks = registerHooks({
  load: (url, context, nextLoad) =>
    url.endsWith(".css") ? { format: "module", source: "export default {}", shortCircuit: true } : nextLoad(url, context),
})
after(() => hooks.deregister())

const { MemoryBrowser } = await import("../../../src/features/resources/memory-page.tsx")
const originalFetch = globalThis.fetch
after(() => { globalThis.fetch = originalFetch })

const REV_1 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const REV_2 = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
const REV_MISSING = "cccccccccccccccccccccccccccccccc"

function buildFixture() {
  const globalSource = {
    id: "src-global",
    harness: "claude" as const,
    scope: "global" as const,
    origin: "directory",
    label: "user · AGENTS.md",
    path: "/home/u/.claude/AGENTS.md",
    cwd: null,
    writable: true,
    canAdd: false,
    level: "user",
  }
  const managedSource = {
    id: "src-managed",
    harness: "claude" as const,
    scope: "global" as const,
    origin: "directory",
    label: "managed · CLAUDE.md",
    path: "/etc/claude-code/CLAUDE.md",
    cwd: null,
    writable: false,
    canAdd: false,
    level: "managed",
  }
  const projectSource = {
    id: "src-proj",
    harness: "claude" as const,
    scope: "project" as const,
    origin: "directory",
    label: "project · AGENTS.md",
    path: "/work/app/AGENTS.md",
    cwd: "/work/app",
    writable: true,
    canAdd: false,
    level: "project",
  }
  const autoSource = {
    id: "src-auto",
    harness: "claude" as const,
    scope: "project" as const,
    origin: "directory",
    label: "Auto memory · app",
    path: "/home/u/.claude/projects/app/memory",
    cwd: "/work/app",
    writable: true,
    canAdd: false,
    level: "project",
  }
  const lockedAutoSource = {
    id: "src-auto-locked",
    harness: "claude" as const,
    scope: "project" as const,
    origin: "directory",
    label: "Auto memory · locked-app",
    path: "/home/u/.claude/projects/locked/memory",
    cwd: "/work/locked-app",
    writable: true,
    canAdd: false,
    level: "project",
  }
  const ancestorSource = {
    id: "src-anc",
    harness: "claude" as const,
    scope: "project" as const,
    origin: "directory",
    label: "ancestor · CLAUDE.md",
    path: "/work/CLAUDE.md",
    cwd: "/work",
    writable: true,
    canAdd: false,
    level: "ancestor",
  }

  const autoApp: AutoMemoryProject = {
    sourceId: autoSource.id,
    cwd: "/work/app",
    path: autoSource.path,
    enabled: true,
    canToggle: true,
    settingsPath: "/work/app/.claude/settings.local.json",
    reason: null,
  }
  const autoLocked: AutoMemoryProject = {
    sourceId: lockedAutoSource.id,
    cwd: "/work/locked-app",
    path: lockedAutoSource.path,
    enabled: false,
    canToggle: false,
    settingsPath: "/work/locked-app/.claude/settings.local.json",
    reason: "CLAUDE_CODE_DISABLE_AUTO_MEMORY controls this setting",
  }

  const details: Record<string, MemoryDetail> = {
    "id-global": {
      id: "id-global",
      sourceId: globalSource.id,
      name: "AGENTS.md",
      path: globalSource.path,
      kind: "instruction",
      exists: true,
      canDelete: false,
      size: 20,
      enabled: true,
      source: globalSource,
      content: "# Global instructions",
      revision: REV_1,
    },
    "id-managed": {
      id: "id-managed",
      sourceId: managedSource.id,
      name: "CLAUDE.md",
      path: managedSource.path,
      kind: "instruction",
      exists: true,
      canDelete: false,
      size: 16,
      enabled: true,
      source: managedSource,
      content: "# Managed policy",
      revision: REV_1,
    },
    "id-missing": {
      id: "id-missing",
      sourceId: projectSource.id,
      name: "AGENTS.md",
      path: projectSource.path,
      kind: "instruction",
      exists: false,
      canDelete: false,
      size: 0,
      enabled: true,
      source: projectSource,
      content: "",
      revision: REV_MISSING,
    },
    "id-auto-file": {
      id: "id-auto-file",
      sourceId: autoSource.id,
      name: "MEMORY.md",
      path: `${autoSource.path}/MEMORY.md`,
      kind: "auto",
      exists: true,
      canDelete: true,
      size: 64,
      enabled: true,
      source: autoSource,
      content: "---\nname: learned-note\ndescription: \"meta\"\n---\n\n# Learned note",
      revision: REV_1,
    },
    "id-anc": {
      id: "id-anc",
      sourceId: ancestorSource.id,
      name: "CLAUDE.md",
      path: ancestorSource.path,
      kind: "instruction",
      exists: true,
      canDelete: false,
      size: 10,
      enabled: true,
      source: ancestorSource,
      content: "# Ancestor",
      revision: REV_1,
    },
  }

  const makeList = (): MemoryList => ({
    projects: ["/work/app", "/work/locked-app"],
    diagnostics: [{ path: "/work/bad", message: "Could not read memory file" }],
    autoMemory: [structuredClone(autoApp), structuredClone(autoLocked)],
    groups: [
      { source: globalSource, items: [details["id-global"]!] },
      { source: managedSource, items: [details["id-managed"]!] },
      { source: projectSource, items: [details["id-missing"]!] },
      { source: autoSource, items: details["id-auto-file"] ? [details["id-auto-file"]] : [] },
      { source: lockedAutoSource, items: [] },
      { source: ancestorSource, items: [details["id-anc"]!] },
    ],
  })

  return { details, autoApp, autoLocked, makeList }
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

test("MemoryBrowser lists sections, creates missing instructions, edits with live preview, and saves with revision", async () => {
  const fixture = buildFixture()
  const requests: { url: string; method: string; body?: Record<string, unknown> }[] = []

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), "http://localhost")
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined
    requests.push({ url: url.pathname + url.search, method, body })
    if (url.pathname === "/api/sandbox/resource/memory" && method === "GET") {
      return Response.json(fixture.makeList())
    }
    const match = /^\/api\/sandbox\/resource\/memory\/([^/]+)$/u.exec(url.pathname)
    if (match) {
      const id = match[1]!
      if (method === "GET") return Response.json(fixture.details[id])
      if (method === "PATCH") {
        const current = fixture.details[id]!
        const content = String(body?.content ?? "")
        const updated: MemoryDetail = { ...current, content, exists: true, size: content.length, revision: REV_2 }
        fixture.details[id] = updated
        return Response.json(updated)
      }
    }
    return Response.json({ detail: "Not found" }, { status: 404 })
  }

  const page = await render(<MemoryBrowser harness="claude" />)
  try {
    await flush()
    assert.ok(page.host.querySelector('[data-memory-list-header]'))
    assert.ok(page.host.querySelector('[data-memory-item="id-global"]')?.textContent?.includes("AGENTS.md"))
    const missing = page.host.querySelector<HTMLElement>('[data-memory-item="id-missing"]')!
    assert.ok(missing.textContent?.includes("AGENTS.md"))
    assert.equal(missing.textContent?.includes("CLAUDE.md"), false)
    assert.ok(page.host.textContent?.includes("Discovery diagnostics (1)"))

    // Open missing instruction -> shows missing hint & Create & edit button
    await click(missing)
    await act(async () => { await import("../../../src/features/resources/memory-detail.tsx") })
    await flush()
    assert.ok(page.host.textContent?.includes("has not been created yet"))
    assert.ok(page.host.textContent?.includes("/work/app/AGENTS.md"))
    await click(button("Create & edit"))

    const editor = page.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Memory file content"]')!
    assert.ok(editor)
    await type(editor, "# Project guide\n\nFollow strict rules.")
    assert.ok(page.host.textContent?.includes("Unsaved"))

    // Preview draft before saving
    await click([...page.host.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent === "Preview")!)
    assert.ok(page.host.textContent?.includes("Follow strict rules."))

    await click(button("Save"))
    await flush()

    const patch = requests.find((entry) => entry.method === "PATCH")
    assert.deepEqual(patch, {
      url: "/api/sandbox/resource/memory/id-missing?harness=claude",
      method: "PATCH",
      body: { content: "# Project guide\n\nFollow strict rules.", revision: REV_MISSING },
    })
    assert.ok(page.host.textContent?.includes("Saved."))
    assert.equal(page.host.querySelector('[data-memory-item="id-missing"]')?.textContent?.includes("Not created"), false)
  } finally {
    await page.close()
  }
})

test("HTTP 409 conflict preserves draft and Reload fetches latest disk version; dirty switch prompts discard confirmation", async () => {
  const fixture = buildFixture()
  let conflictOnce = true

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), "http://localhost")
    const method = init?.method ?? "GET"
    if (url.pathname === "/api/sandbox/resource/memory" && method === "GET") return Response.json(fixture.makeList())
    const match = /^\/api\/sandbox\/resource\/memory\/([^/]+)$/u.exec(url.pathname)
    if (match) {
      const id = match[1]!
      if (method === "GET") return Response.json(fixture.details[id])
      if (method === "PATCH") {
        if (conflictOnce) {
          conflictOnce = false
          fixture.details[id] = { ...fixture.details[id]!, content: "# External edit", revision: REV_2 }
          return Response.json({ detail: "The file changed on disk. Reload before saving." }, { status: 409 })
        }
        const body = JSON.parse(String(init?.body)) as { content: string }
        fixture.details[id] = { ...fixture.details[id]!, content: body.content, revision: REV_1 }
        return Response.json(fixture.details[id])
      }
    }
    return Response.json({ detail: "Not found" }, { status: 404 })
  }

  const page = await render(<MemoryBrowser harness="claude" />)
  try {
    await flush()
    await click(page.host.querySelector<HTMLElement>('[data-memory-item="id-global"]')!)
    await flush()
    await click(button("Edit"))
    const editor = page.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Memory file content"]')!
    await type(editor, "# My local draft")

    // Trigger 409 conflict -> draft stays intact and Reload button appears
    await click(button("Save"))
    await flush()
    assert.ok(page.host.textContent?.includes("The file changed on disk"))
    assert.equal(editor.value, "# My local draft")

    // Clicking another item while dirty asks for discard confirmation
    await click(page.host.querySelector<HTMLElement>('[data-memory-item="id-managed"]')!)
    assert.ok(document.body.textContent?.includes("Discard unsaved changes?"))
    await click(button("Keep editing"))
    assert.equal(editor.value, "# My local draft")

    // Reload pulls the latest disk content and clears conflict
    await click(button("Reload"))
    await flush()
    assert.equal(editor.value, "# External edit")
    assert.equal(page.host.textContent?.includes("The file changed on disk"), false)

    // Edit again and discard when switching to managed read-only file
    await type(editor, "# Unsaved edit")
    await click(page.host.querySelector<HTMLElement>('[data-memory-item="id-managed"]')!)
    await click(button("Discard"))
    await flush()
    assert.equal(button("Edit").disabled, true)
    assert.equal(button("Delete").disabled, true)
  } finally {
    await page.close()
  }
})

test("auto memory Switch is controlled, blocks duplicate saves, shows failure without flipping, and supports deleting auto memory files", async () => {
  const fixture = buildFixture()
  let finishToggle!: (response: Response) => void
  const mutations: { url: string; method: string; body: unknown }[] = []

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), "http://localhost")
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (method !== "GET") mutations.push({ url: url.pathname + url.search, method, body })
    if (url.pathname === "/api/sandbox/resource/memory" && method === "GET") return Response.json(fixture.makeList())
    if (url.pathname === "/api/sandbox/resource/memory/auto/enabled" && method === "PUT") {
      return new Promise((resolve) => { finishToggle = resolve })
    }
    const match = /^\/api\/sandbox\/resource\/memory\/([^/]+)$/u.exec(url.pathname)
    if (match) {
      const id = match[1]!
      if (method === "GET") return Response.json(fixture.details[id])
      if (method === "DELETE") {
        delete fixture.details[id]
        return new Response(null, { status: 204 })
      }
    }
    return Response.json({ detail: "Not found" }, { status: 404 })
  }

  const page = await render(<MemoryBrowser harness="claude" />)
  try {
    await flush()
    const toggle = button("Enable auto memory for app")
    assert.equal(toggle.getAttribute("aria-checked"), "true")

    // Controlled switch does not flip before server resolves & ignores duplicate clicks
    await click(toggle)
    await click(toggle)
    assert.equal(mutations.length, 1)
    assert.equal(toggle.disabled, true)
    assert.equal(toggle.getAttribute("aria-checked"), "true")

    fixture.autoApp.enabled = false
    await act(async () => finishToggle(Response.json(structuredClone(fixture.autoApp))))
    assert.equal(toggle.disabled, false)
    assert.equal(toggle.getAttribute("aria-checked"), "false")

    // Failure keeps previous checked state and renders inline error
    await click(toggle)
    await act(async () => finishToggle(Response.json({ detail: "Settings write denied" }, { status: 403 })))
    assert.equal(toggle.getAttribute("aria-checked"), "false")
    assert.ok(page.host.textContent?.includes("Settings write denied"))

    // Expand second project to verify locked switch displays its reason
    await click(button("Project locked-app"))
    const lockedToggle = button("Enable auto memory for locked-app")
    assert.equal(lockedToggle.disabled, true)
    assert.ok(page.host.textContent?.includes("CLAUDE_CODE_DISABLE_AUTO_MEMORY controls this setting"))

    // Select auto memory file: Preview strips frontmatter while Source preserves it, then delete via AlertDialog
    await click(page.host.querySelector<HTMLElement>('[data-memory-item="id-auto-file"]')!)
    await flush()
    assert.ok(page.host.textContent?.includes("Learned note"))
    assert.equal(page.host.textContent?.includes("name: learned-note"), false)
    await click([...page.host.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent === "Source")!)
    assert.ok(page.host.textContent?.includes("name: learned-note"))
    assert.equal(button("Delete").disabled, false)
    await click(button("Delete"))
    assert.ok(document.body.textContent?.includes("permanently removed"))
    // Confirm delete inside AlertDialog (last Delete button in DOM)
    const deleteButtons = [...document.querySelectorAll<HTMLButtonElement>("button")].filter((el) => el.textContent === "Delete")
    await click(deleteButtons.at(-1)!)
    await flush()

    const del = mutations.find((entry) => entry.method === "DELETE")
    assert.deepEqual(del, {
      url: "/api/sandbox/resource/memory/id-auto-file?harness=claude",
      method: "DELETE",
      body: { revision: REV_1 },
    })
    assert.equal(page.host.querySelector('[data-memory-item="id-auto-file"]'), null)
  } finally {
    await page.close()
  }
})

test("search filters the memory rail and expands matching ancestor sections", async () => {
  const fixture = buildFixture()
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost")
    if (url.pathname === "/api/sandbox/resource/memory") return Response.json(fixture.makeList())
    return Response.json({ detail: "Not found" }, { status: 404 })
  }

  const page = await render(<MemoryBrowser harness="claude" />)
  try {
    await flush()
    // Ancestor section is collapsed by default so its item isn't mounted yet
    assert.equal(page.host.querySelector('[data-memory-item="id-anc"]'), null)
    await click(button("Search memory"))
    const searchInput = page.host.querySelector<HTMLInputElement>('input[aria-label="Search memory"]')!
    await type(searchInput, "ancestor")
    assert.ok(page.host.querySelector('[data-memory-item="id-anc"]'))
    assert.equal(page.host.querySelector('[data-memory-item="id-auto-file"]'), null)
  } finally {
    await page.close()
  }
})

test("editing supports Cmd/Ctrl+S save and enforces the 1 MB limit; Pi inactive instruction renders Inactive badge", async () => {
  const piActive = {
    id: "pi-active",
    sourceId: "src-pi-active",
    name: "AGENTS.md",
    path: "/work/app/AGENTS.md",
    kind: "instruction" as const,
    exists: true,
    canDelete: false,
    size: 12,
    enabled: true,
    source: {
      id: "src-pi-active",
      harness: "pi" as const,
      scope: "project" as const,
      origin: "directory",
      label: "project · AGENTS.md",
      path: "/work/app/AGENTS.md",
      cwd: "/work/app",
      writable: true,
      canAdd: false,
      level: "project",
    },
    content: "# Pi rules",
    revision: REV_1,
  }
  const piInactive = {
    id: "pi-inactive",
    sourceId: "src-pi-inactive",
    name: "CLAUDE.md",
    path: "/work/app/CLAUDE.md",
    kind: "instruction" as const,
    exists: true,
    canDelete: false,
    size: 10,
    enabled: false,
    source: {
      id: "src-pi-inactive",
      harness: "pi" as const,
      scope: "project" as const,
      origin: "directory",
      label: "project · CLAUDE.md",
      path: "/work/app/CLAUDE.md",
      cwd: "/work/app",
      writable: true,
      canAdd: false,
      level: "project",
    },
    content: "# Shadowed",
    revision: REV_1,
  }
  let savedPayload: Record<string, unknown> | null = null
  const list: MemoryList = {
    projects: ["/work/app"],
    diagnostics: [],
    autoMemory: [],
    groups: [
      { source: piActive.source, items: [piActive] },
      { source: piInactive.source, items: [piInactive] },
    ],
  }
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), "http://localhost")
    if (url.pathname === "/api/sandbox/resource/memory") return Response.json(list)
    if (url.pathname.endsWith("/pi-inactive") && !init?.method) return Response.json(piInactive)
    if (url.pathname.endsWith("/pi-active") && !init?.method) return Response.json(piActive)
    if (url.pathname.endsWith("/pi-active") && init?.method === "PATCH") {
      savedPayload = JSON.parse(String(init.body)) as Record<string, unknown>
      return Response.json({ ...piActive, content: String(savedPayload.content), revision: REV_2 })
    }
    return Response.json({ detail: "Not found" }, { status: 404 })
  }

  const page = await render(<MemoryBrowser harness="pi" />)
  try {
    await flush()
    assert.ok(page.host.querySelector('[data-memory-item="pi-inactive"]')?.textContent?.includes("Inactive"))
    await click(page.host.querySelector<HTMLElement>('[data-memory-item="pi-inactive"]')!)
    await flush()
    assert.ok(page.host.textContent?.includes("Not currently loaded due to instruction-file precedence or settings."))

    await click(page.host.querySelector<HTMLElement>('[data-memory-item="pi-active"]')!)
    await flush()
    await click(button("Edit"))
    const editor = page.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Memory file content"]')!

    // Over 1 MB disables Save and surfaces error message
    await type(editor, "a".repeat(1024 * 1024 + 1))
    assert.ok(page.host.textContent?.includes("Content must be 1 MB or smaller"))
    assert.equal(button("Save").disabled, true)

    // Normal edit + Cmd/Ctrl+S saves directly
    await type(editor, "# Updated via shortcut")
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true }))
    })
    await flush()
    assert.deepEqual(savedPayload, { content: "# Updated via shortcut", revision: REV_1 })
  } finally {
    await page.close()
  }
})

test("MEMORY.md relative links navigate to sibling memory files and render non-memory relative links without [blocked]", async () => {
  const autoDir = "/home/u/.claude/projects/app/memory"
  const autoSrc: ResourceSource = {
    id: "auto-src",
    harness: "claude",
    scope: "project",
    origin: "directory",
    label: "Auto memory · app",
    path: autoDir,
    cwd: "/work/app",
    writable: true,
    canAdd: false,
    level: "project",
  }
  const indexItem: MemoryFile = {
    id: "mem-index",
    sourceId: "auto-src",
    name: "MEMORY.md",
    path: `${autoDir}/MEMORY.md`,
    kind: "auto",
    exists: true,
    canDelete: true,
    size: 120,
    enabled: true,
  }
  const topicItem: MemoryFile = {
    id: "mem-topic",
    sourceId: "auto-src",
    name: "agent-runner-test-flakiness-under-load.md",
    path: `${autoDir}/agent-runner-test-flakiness-under-load.md`,
    kind: "auto",
    exists: true,
    canDelete: true,
    size: 90,
    enabled: true,
  }
  const indexDetail: MemoryDetail = {
    ...indexItem,
    source: autoSrc,
    content: "- [Agent runner test flakiness under load](agent-runner-test-flakiness-under-load.md) — details\n- [Design doc](docs/front-end-desgin.md)",
    revision: REV_1,
  }
  const topicDetail: MemoryDetail = {
    ...topicItem,
    source: autoSrc,
    content: "---\nname: flakiness\n---\n\nRun serial tests when needed.",
    revision: REV_2,
  }
  const list: MemoryList = {
    projects: ["/work/app"],
    diagnostics: [],
    autoMemory: [{ sourceId: "auto-src", cwd: "/work/app", path: autoDir, enabled: true, canToggle: true, settingsPath: "/work/app/.claude/settings.local.json", reason: null }],
    groups: [{ source: autoSrc, items: [indexItem, topicItem] }],
  }

  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost")
    if (url.pathname === "/api/sandbox/resource/memory") return Response.json(list)
    if (url.pathname.endsWith("/mem-index")) return Response.json(indexDetail)
    if (url.pathname.endsWith("/mem-topic")) return Response.json(topicDetail)
    return Response.json({ detail: "Not found" }, { status: 404 })
  }

  const page = await render(<MemoryBrowser harness="claude" />)
  try {
    await flush()
    await click(page.host.querySelector<HTMLElement>('[data-memory-item="mem-index"]')!)
    await flush()

    assert.ok(!page.host.textContent?.includes("[blocked]"))
    const navLink = page.host.querySelector<HTMLButtonElement>('button[data-relative-link="agent-runner-test-flakiness-under-load.md"]')
    assert.ok(navLink, "expected clickable button for sibling memory file")
    const plainLink = page.host.querySelector<HTMLElement>('span[data-relative-link="docs/front-end-desgin.md"]')
    assert.ok(plainLink, "expected plain span for non-memory relative link")
    assert.equal(plainLink?.getAttribute("title"), "docs/front-end-desgin.md")

    // Clicking the relative memory link navigates directly to that memory file
    await click(navLink!)
    await flush()
    assert.ok(page.host.querySelector("[data-memory-header]")?.textContent?.includes("agent-runner-test-flakiness-under-load.md"))
    assert.ok(page.host.textContent?.includes("Run serial tests when needed."))

    // Navigating via relative link while dirty in edit Preview still triggers the unsaved discard dialog
    await click(page.host.querySelector<HTMLElement>('[data-memory-item="mem-index"]')!)
    await flush()
    await click(button("Edit"))
    const editor = page.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Memory file content"]')!
    await type(editor, `${indexDetail.content}\n- unsaved note`)
    await click([...page.host.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent === "Preview")!)
    const editPreviewLink = page.host.querySelector<HTMLButtonElement>('button[data-relative-link="agent-runner-test-flakiness-under-load.md"]')
    assert.ok(editPreviewLink)
    await click(editPreviewLink!)
    assert.ok(document.body.textContent?.includes("Discard unsaved changes?"))
    await click(button("Discard"))
    await flush()
    assert.ok(page.host.querySelector("[data-memory-header]")?.textContent?.includes("agent-runner-test-flakiness-under-load.md"))
  } finally {
    await page.close()
  }
})
