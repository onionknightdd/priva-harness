import { UNSCOPED, type DraftStore, type DraftTarget } from "@/features/drafts/draft-store"
import { formatFileAnnotation } from "@/features/agent-message/file-annotation"
import type { FileSession, SavedFileSelection } from "./file-assist-provider"
import type { FilePreviewMode } from "../model/file.types"

export function persistAnnotations(store: DraftStore, target: DraftTarget, session: FileSession,
  mode: FilePreviewMode | null, base?: string) {
  if (!session.items.length) { store.remove(target); return }
  const items = session.items.map(item => {
    if (!item.position || !("range" in item.position)) return item
    const { range } = item.position
    const code = range.startContainer.parentElement?.closest("code[data-source-line]")
    let column = 0
    if (code) {
      const prefix = range.cloneRange()
      prefix.selectNodeContents(code)
      prefix.setEnd(range.startContainer, range.startOffset)
      column = prefix.toString().length
    }
    return { ...item, position: { column } }
  })
  store.save(target, { ...session, items }, { mode: mode ?? undefined, base, count: items.length })
}

// Acknowledgement belongs to one run and the exact references handed off to
// it. New notes created while that run was queued must survive.
export async function acknowledgeNotes(store: DraftStore, destination: string, text: string) {
  if (!text.includes("file_annotation") && !text.includes("[OpenMotion]")) return
  for (const entry of store.getSnapshot().entries) {
    if (entry.scope !== destination && entry.scope !== UNSCOPED) continue
    if (entry.kind === "model" || entry.kind === "motion") {
      const draft = await store.json<{ handoff?: string; destination?: string }>(entry)
      if (draft?.handoff && draft.destination === destination && text.includes(draft.handoff) &&
        store.find(entry)?.revision === entry.revision) store.remove(entry)
      continue
    }
    if (entry.kind !== "annotations") continue
    const session = await store.json<FileSession>(entry)
    if (!session || store.find(entry)?.revision !== entry.revision) continue
    const items = session.items.filter(item => item.destination !== destination ||
      !text.includes(formatFileAnnotation(item.annotation)))
    if (items.length < session.items.length) {
      persistAnnotations(store, entry, { ...session, items }, entry.mode ?? null, entry.base)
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
