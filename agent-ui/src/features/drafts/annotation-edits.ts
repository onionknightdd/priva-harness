import type { DraftEntry, DraftTarget } from "./draft-store"
import type { FileSession, SavedFileSelection } from "../files/element-assist/file-assist-provider"

// Only the changed notes go into the local input journal. No DOM nodes, source
// document or unrelated annotations are copied on the keystroke path.
export type AnnotationEdit = {
  target: DraftTarget
  mode?: DraftEntry["mode"]
  base?: string
  previous?: string
  revision: string
  items: SavedFileSelection[]
}

export function storedSelection(item: SavedFileSelection): SavedFileSelection {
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
}

export function mergeAnnotationEdits(edit: AnnotationEdit, entry?: DraftEntry, saved?: FileSession): FileSession {
  const items = [...(saved?.items ?? [])]
  let nextIndex = saved?.nextIndex ?? 1
  for (const item of edit.items) {
    const id = item.annotation.selectionId
    const at = items.findIndex(other => other.annotation.selectionId === id)
    if (at >= 0) {
      // If another device changed the same note, retain both variants.
      if (!edit.previous || entry?.revision === edit.previous || items[at].question === item.question) {
        items[at] = { ...item, annotation: { ...item.annotation, index: items[at].annotation.index } }
        continue
      }
    }
    const annotation = { ...item.annotation, selectionId: at < 0 ? id : crypto.randomUUID(), index: nextIndex++ }
    items.push({ ...item, annotation })
  }
  return { revision: saved?.revision ?? edit.revision, nextIndex, items }
}
