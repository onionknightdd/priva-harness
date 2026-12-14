import type { SavedFileSelection } from "../element-assist/file-assist-provider"
import { comparePages } from "./office-diff"
import { assetSignatures } from "./office-assets"
import { restorePagePosition } from "./page-position"
import { compareSheets } from "./sheet-diff"
import type { OfficeView, OfficeVersion } from "./office-view"

export type LoadedView = { version: OfficeVersion; view: OfficeView }

export async function restoreOfficeView(before: LoadedView, after: LoadedView, annotations: SavedFileSelection[], signal: AbortSignal) {
  const old = before.view, next = after.view
  if (old.kind === "spreadsheet" && next.kind === "spreadsheet") {
    const changes = await compareSheets(old.workbook, next.workbook, annotations, signal)
    signal.throwIfAborted()
    const from = old.viewer, to = next.viewer
    const sheet = to.sheetNames.indexOf(from.sheetNames[from.sheetIndex])
    const index = sheet < 0 ? Math.min(from.sheetIndex, to.sheetCount - 1) : sheet
    if (to.sheetIndex !== index) await to.goToSheet(index)
    signal.throwIfAborted()
    to.setScale(from.getScale())
    if (sheet >= 0 && from.selectionState) to.setSelection(from.selectionState)
    await to.setViewportOffset(from.getViewportOffset())
    return changes
  }
  if (old.kind === "spreadsheet" || next.kind === "spreadsheet") throw new Error("Unexpected Office format change")
  const [a, b, assetsA, assetsB] = await Promise.all([
    old.items(), next.items(), assetSignatures(before.version.data), assetSignatures(after.version.data),
  ])
  signal.throwIfAborted()
  const { changes, matches } = comparePages(a, b, annotations, assetsA, assetsB)
  restorePagePosition(old, next, matches)
  return changes
}
