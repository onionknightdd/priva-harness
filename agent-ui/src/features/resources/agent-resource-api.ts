import { resolveRelativeMarkdownPath } from "@/features/files/preview/renderers/relative-markdown-links"
import { normalizeFilePath } from "@/lib/file-path"
import { jsonRequest, resourceProjectName, resourceRequest, resourceUrl, type ResourceList, type ResourceQuery, type ResourceSource } from "./resource-api"

export type AgentResourceKind = "subagents" | "memory"
export const MEMORY_MAX_BYTES = 1024 * 1024
export type Subagent = {
  id: string; sourceId: string; name: string; description: string; path: string
  model: string | null; enabled: boolean; effective: boolean | null
}
export type SubagentDetail = Subagent & {
  source: ResourceSource; definition: Record<string, unknown>; prompt: string; revision: string
}
export type SubagentCatalog = { tools: string[]; fields: string[]; memoryScopes: string[]; modelHint: string }
export type MemoryFile = {
  id: string; sourceId: string; name: string; path: string; kind: "instruction" | "auto" | "agent"
  exists: boolean; canDelete: boolean; size: number; enabled: boolean
}
export type MemoryDetail = MemoryFile & { source: ResourceSource; content: string; revision: string }
export type AutoMemoryProject = {
  sourceId: string; cwd: string; path: string; enabled: boolean; canToggle: boolean; settingsPath: string; reason: string | null
}
export type MemoryList = ResourceList<MemoryFile> & { autoMemory: AutoMemoryProject[] }
export type MemoryEntry = { item: MemoryFile; source: ResourceSource; displayName: string }
export type MemoryAgentGroup = { source: ResourceSource; agentName: string; items: MemoryEntry[] }
export type MemoryProjectSection = {
  cwd: string; name: string; instructions: MemoryEntry[]
  autoMemory: { config: AutoMemoryProject; source: ResourceSource | null; items: MemoryEntry[] } | null
  agents: MemoryAgentGroup[]
}
export type MemoryAncestorSection = { cwd: string; name: string; instructions: MemoryEntry[] }
export type OrganizedMemory = {
  global: { instructions: MemoryEntry[]; agents: MemoryAgentGroup[] }
  projects: MemoryProjectSection[]
  ancestors: MemoryAncestorSection[]
  hasMatches: boolean
}
export type TestFrame = { type: string; text?: string; message?: string; name?: string; toolName?: string; output?: string; [key: string]: unknown }

export function fetchMemoryList(query: ResourceQuery, init?: RequestInit): Promise<MemoryList> {
  return resourceRequest<MemoryList>("memory", query, init)
}

export function fetchMemoryDetail(query: ResourceQuery, id: string, init?: RequestInit): Promise<MemoryDetail> {
  return resourceRequest<MemoryDetail>(`memory/${id}`, query, init)
}

export function saveMemoryFile(query: ResourceQuery, id: string, content: string, revision: string): Promise<MemoryDetail> {
  return resourceRequest<MemoryDetail>(`memory/${id}`, query, jsonRequest("PATCH", { content, revision }))
}

export function deleteMemoryFile(query: ResourceQuery, id: string, revision: string): Promise<void> {
  return resourceRequest<void>(`memory/${id}`, query, jsonRequest("DELETE", { revision }))
}

export function toggleAutoMemory(query: ResourceQuery & { cwd: string }, enabled: boolean): Promise<AutoMemoryProject> {
  return resourceRequest<AutoMemoryProject>("memory/auto/enabled", query, jsonRequest("PUT", { enabled }))
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

export function formatMemoryBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const FRONTMATTER_RE = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u

export function stripMarkdownFrontmatter(content: string): string {
  const match = FRONTMATTER_RE.exec(content)
  if (!match) return content
  const block = match[1] ?? ""
  // Require a YAML mapping line so two horizontal rules (`---`) around prose are not stripped.
  if (!/^(?:[ \t]*#[^\r\n]*\r?\n)*[ \t]*[^\s#:\r\n][^:\r\n]*:/u.test(block)) return content
  return content.slice(match[0].length)
}

export function findMemoryLinkTarget(
  list: MemoryList | null,
  current: Pick<MemoryFile, "id" | "sourceId" | "path"> & { source?: Pick<ResourceSource, "cwd"> },
  target: string,
): MemoryFile | null {
  if (!list) return null
  const resolvedPath = resolveRelativeMarkdownPath(current.path, target)
  if (!resolvedPath) return null

  const normalizedTarget = normalizeFilePath(resolvedPath)
  if (normalizeFilePath(current.path) === normalizedTarget) return null

  let sameCwdMatch: MemoryFile | null = null
  let fallbackMatch: MemoryFile | null = null
  for (const group of list.groups) {
    for (const item of group.items) {
      if (normalizeFilePath(item.path) !== normalizedTarget) continue
      if (item.sourceId === current.sourceId) return item
      if (!sameCwdMatch && current.source?.cwd && group.source.cwd === current.source.cwd) {
        sameCwdMatch = item
      }
      if (!fallbackMatch) fallbackMatch = item
    }
  }
  return sameCwdMatch ?? fallbackMatch
}

function relativeToPrefix(path: string, base: string): string | null {
  const normalizedBase = base.replace(/[\\/]+$/u, "")
  if (!normalizedBase) return null
  if (path.startsWith(`${normalizedBase}/`) || path.startsWith(`${normalizedBase}\\`)) {
    return path.slice(normalizedBase.length + 1)
  }
  return null
}

export function memoryDisplayName(item: MemoryFile, source: ResourceSource): string {
  if (item.kind === "auto" || item.kind === "agent") {
    return relativeToPrefix(item.path, source.path) ?? item.name
  }
  if (source.cwd) {
    return relativeToPrefix(item.path, source.cwd) ?? item.name
  }
  const rulesMatch = /(?:^|[\\/])(rules[\\/].+)$/u.exec(item.path)
  if (rulesMatch?.[1]) return rulesMatch[1].replace(/\\/gu, "/")
  return item.name
}

export function memoryAgentName(source: ResourceSource): string | null {
  const match = /^Agent memory\s*·\s*(.+?)\s*·\s*(?:user|project|local)$/u.exec(source.label)
  return match?.[1] ?? null
}

function matchesSearch(term: string, values: (string | null | undefined)[]): boolean {
  if (!term) return true
  return values.some((value) => (value ?? "").toLocaleLowerCase().includes(term))
}

export function organizeMemoryList(list: MemoryList, search: string): OrganizedMemory {
  const term = search.trim().toLocaleLowerCase()
  const globalInstructions: MemoryEntry[] = []
  const globalAgents: MemoryAgentGroup[] = []
  const projects = new Map<string, MemoryProjectSection>()
  const ancestors = new Map<string, MemoryAncestorSection>()
  const knownProjects = new Set<string>([...list.projects, ...list.autoMemory.map((entry) => entry.cwd)])
  const autoBySourceId = new Map<string, AutoMemoryProject>(list.autoMemory.map((entry) => [entry.sourceId, entry]))

  const getProject = (cwd: string): MemoryProjectSection => {
    let section = projects.get(cwd)
    if (!section) {
      section = { cwd, name: resourceProjectName(cwd), instructions: [], autoMemory: null, agents: [] }
      projects.set(cwd, section)
    }
    return section
  }

  for (const cwd of list.projects) getProject(cwd)
  for (const config of list.autoMemory) {
    const section = getProject(config.cwd)
    section.autoMemory = { config, source: null, items: [] }
  }

  const toEntries = (source: ResourceSource, items: MemoryFile[]): MemoryEntry[] =>
    items.map((item) => ({ item, source, displayName: memoryDisplayName(item, source) }))

  const filterEntries = (entries: MemoryEntry[]): MemoryEntry[] =>
    term ? entries.filter((entry) => matchesSearch(term, [entry.item.name, entry.displayName, entry.item.path, entry.source.label, entry.source.path, entry.source.cwd, entry.item.kind])) : entries

  for (const group of list.groups) {
    const entries = toEntries(group.source, group.items)
    const auto = autoBySourceId.get(group.source.id)
    if (auto) {
      const section = getProject(auto.cwd)
      section.autoMemory = { config: auto, source: group.source, items: filterEntries(entries) }
      continue
    }
    const agentName = memoryAgentName(group.source)
    if (agentName !== null || group.items.some((item) => item.kind === "agent")) {
      const filtered = filterEntries(entries)
      const labelMatches = matchesSearch(term, [agentName, group.source.label, group.source.path, group.source.cwd, "agent", "agent memory"])
      if (term && filtered.length === 0 && !labelMatches) continue
      const agentGroup: MemoryAgentGroup = { source: group.source, agentName: agentName ?? group.source.label, items: filtered }
      if (group.source.scope === "global" || !group.source.cwd) globalAgents.push(agentGroup)
      else getProject(group.source.cwd).agents.push(agentGroup)
      continue
    }
    const filtered = filterEntries(entries)
    if (filtered.length === 0) continue
    if (group.source.scope === "global" || !group.source.cwd) {
      globalInstructions.push(...filtered)
    } else if (group.source.level === "ancestor" && !knownProjects.has(group.source.cwd)) {
      let ancestor = ancestors.get(group.source.cwd)
      if (!ancestor) {
        ancestor = { cwd: group.source.cwd, name: resourceProjectName(group.source.cwd), instructions: [] }
        ancestors.set(group.source.cwd, ancestor)
      }
      ancestor.instructions.push(...filtered)
    } else {
      getProject(group.source.cwd).instructions.push(...filtered)
    }
  }

  const projectSections: MemoryProjectSection[] = []
  for (const section of projects.values()) {
    let autoMemory = section.autoMemory
    if (autoMemory && term) {
      const autoMetaMatches = matchesSearch(term, [autoMemory.config.cwd, autoMemory.config.path, autoMemory.source?.label, "auto", "auto memory", "自动记忆"])
      if (autoMemory.items.length === 0 && !autoMetaMatches) autoMemory = null
    }
    const next: MemoryProjectSection = { ...section, autoMemory }
    if (next.instructions.length > 0 || next.autoMemory !== null || next.agents.length > 0) {
      projectSections.push(next)
    }
  }

  const ancestorSections = [...ancestors.values()].filter((section) => section.instructions.length > 0)
  const hasMatches = globalInstructions.length > 0 || globalAgents.length > 0 || projectSections.length > 0 || ancestorSections.length > 0
  return {
    global: { instructions: globalInstructions, agents: globalAgents },
    projects: projectSections,
    ancestors: ancestorSections,
    hasMatches,
  }
}

/** Incremental SSE parsing keeps UTF-8 and event boundaries intact across network chunks. */
export async function consumeAgentTestStream(stream: ReadableStream<Uint8Array>, onFrame: (frame: TestFrame) => void): Promise<void> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  const consume = (flush = false) => {
    buffer = buffer.replace(/\r\n/g, "\n")
    let boundary: number
    while ((boundary = buffer.indexOf("\n\n")) >= 0) {
      const event = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary + 2)
      const data = event.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n")
      if (data) onFrame(JSON.parse(data) as TestFrame)
    }
    if (flush && buffer.trim()) throw new Error("The test stream ended with an incomplete event")
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) { buffer += decoder.decode(); consume(true); break }
      buffer += decoder.decode(value, { stream: true })
      consume()
    }
  } catch (error) {
    await reader.cancel(error)
    throw error
  } finally { reader.releaseLock() }
}

export async function runSubagentTest(query: ResourceQuery, id: string, prompt: string, signal: AbortSignal, onFrame: (frame: TestFrame) => void): Promise<void> {
  const response = await fetch(resourceUrl(`subagents/${id}/test/stream`, query), { ...jsonRequest("POST", { prompt }), signal })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: string } | null
    throw new Error(body?.detail || `Request failed (${response.status})`)
  }
  if (!response.body) throw new Error("The server did not return a test stream")
  let completed = false
  await consumeAgentTestStream(response.body, (frame) => {
    if (["run.completed", "run.failed", "run.aborted"].includes(frame.type) && !frame.parentToolUseId) completed = true
    onFrame(frame)
  })
  if (!completed) throw new Error("The test stream ended before the run finished")
}
