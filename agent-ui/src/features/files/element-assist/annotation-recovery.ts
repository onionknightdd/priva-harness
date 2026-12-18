import { storedSelection } from "@/features/drafts/annotation-edits"
import { UNSCOPED, type DraftStore, type DraftTarget, type DraftEntry } from "@/features/drafts/draft-store"
import { parseMessageSelections } from "@/features/agent-message/message-select-action"
import { formatFileAnnotation } from "@/features/agent-message/file-annotation"
import type { FileSession, SavedFileSelection } from "./file-assist-provider"
import type { FilePreviewMode } from "../model/file.types"

export function persistAnnotations(store: DraftStore, target: DraftTarget, session: FileSession,
  mode: FilePreviewMode | null, base?: string) {
  if (!session.items.length) { store.remove(target); return }
  const items = session.items.map(storedSelection)
  store.save(target, { ...session, items }, { mode: mode ?? undefined, base, count: items.length })
}

type Handoff = { entry: DraftEntry; session?: FileSession; sent?: Map<string, string> }

// Capture the IDs at queue time. An identical selection added while the model
// request is waiting must never be consumed by the older receipt.
export async function prepareNotes(store: DraftStore, destination: string, text: string) {
  const handoffs: Handoff[] = []
  if (!text.includes("file_annotation") && !text.includes("[OpenMotion]")) return handoffs
  const paths = new Set<string>()
  const models = new Set<string>()
  const projects = new Set<string>()
  for (const part of parseMessageSelections(text)) {
    if (part.type === "motion_project") projects.add(part.project.projectId)
    if (part.type !== "file_annotation") continue
    const files = part.annotation.kind === "model" ? models : paths
    files.add(part.annotation.filePath)
  }
  const candidates: DraftEntry[] = []
  const scopes = new Set([destination, UNSCOPED])
  for (const scope of scopes) {
    for (const [kind, files] of [["annotations", paths], ["model", models]] as const) {
      for (const path of files) {
        const target = { scope, kind, path }
        if (kind === "annotations") store.flushInput(target)
        const entry = store.find(target)
        if (entry) candidates.push(entry)
      }
    }
  }
  if (projects.size) {
    for (const entry of store.getSnapshot().entries) {
      if (entry.kind !== "motion" || !scopes.has(entry.scope)) continue
      const [, project] = JSON.parse(entry.path) as [string, string]
      if (projects.has(project)) candidates.push(entry)
    }
  }
  for (const entry of candidates) {
    if (store.find(entry)?.revision !== entry.revision) continue
    if (entry.kind !== "annotations") {
      const draft = await store.json<{ handoff?: string; destination?: string }>(entry)
      if (draft?.handoff && draft.destination === destination && text.includes(draft.handoff)) handoffs.push({ entry })
      continue
    }
    const session = await store.json<FileSession>(entry)
    if (!session || store.find(entry)?.revision !== entry.revision) continue
    const sent = new Map<string, string>()
    for (const item of session.items) {
      if (item.destination === destination && text.includes(formatFileAnnotation(item.annotation))) {
        sent.set(item.annotation.selectionId, item.question)
      }
    }
    if (sent.size) handoffs.push({ entry, session, sent })
  }
  return handoffs
}

export async function acknowledgeNotes(store: DraftStore, destination: string, handoffs: Handoff[]) {
  for (const { entry, sent, session } of handoffs) {
    const current = store.find(entry)
    if (!current) continue
    if (!sent) {
      if (current.revision === entry.revision) store.remove(entry)
      continue
    }
    store.flushInput(current)
    const revision = store.find(entry)?.revision
    const latest = revision === entry.revision && !store.hasInput(entry)
      ? session : await store.json<FileSession>(entry)
    if (!latest || store.find(entry)?.revision !== revision) continue
    const items = latest.items.filter(item => item.destination !== destination ||
      !sent.has(item.annotation.selectionId) || sent.get(item.annotation.selectionId) !== item.question)
    if (items.length < latest.items.length) {
      persistAnnotations(store, entry, { ...latest, items }, current.mode ?? null, current.base)
    }
  }
}

export function sourceRange(surface: HTMLElement, item: SavedFileSelection) {
  const { annotation, position } = item
  if (annotation.kind !== "text" || !position) return
  if ("range" in position && surface.contains(position.range.startContainer)) return position.range
  const startLine = Number(/^L(\d+)/.exec(annotation.lineNum)?.[1])
  const lines = annotation.selectedText.split(/\r?\n/)
  const code = (n: number) => surface.querySelector<HTMLElement>(`code[data-source-line="${startLine + n}"]`)
  const first = code(0)
  const last = code(lines.length - 1)
  if (!first || !last) return
  const point = (el: Element, offset: number) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      const len = node.textContent?.length ?? 0
      if (len >= offset) return { node, offset }
      offset -= len
    }
  }
  const column = "column" in position ? position.column : 0
  const from = point(first, column)
  const to = point(last, (lines.length === 1 ? column : 0) + lines.at(-1)!.length)
  if (!from || !to) return
  const range = document.createRange()
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  return range
}
