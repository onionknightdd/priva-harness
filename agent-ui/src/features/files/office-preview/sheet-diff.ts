import type { Cell, Worksheet, XlsxWorkbook } from "@silurus/ooxml/xlsx"
import { dequal } from "dequal"
import type { SavedFileSelection } from "../element-assist/file-assist-provider"
import { align } from "./office-diff"
import { emptyChanges } from "./office-view"

const sameValue = (a: Cell, b: Cell) => a.formula === b.formula && a.styleIndex === b.styleIndex && dequal(a.value, b.value)

function annotationForCell(items: SavedFileSelection[], sheet: string, row: number, col: number) {
  const column = (s: string) => Array.from(s).reduce((result, c) => result * 26 + c.charCodeAt(0) - 64, 0)
  return items.find(({ annotation }) => {
    if (annotation.kind !== "spreadsheet" || annotation.sheet !== sheet) return false
    return annotation.cell.split(", ").some(range => {
      const ref = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(range.slice(range.lastIndexOf("!") + 1))
      return ref && column(ref[1]) <= col && col <= column(ref[3] ?? ref[1]) &&
        Number(ref[2]) <= row && row <= Number(ref[4] ?? ref[2])
    })
  })?.annotation.index
}

type Row = Worksheet["rows"][number]

// For inserted bands, align by content first and only accept a displacement
// equal to the change in extent. Filling an empty cell leaves its neighbors alone.
function pairs<T extends { index: number }>(old: T[], next: T[], equal: (a: T, b: T) => boolean, visit: (a?: T, b?: T) => void) {
  const delta = (next.at(-1)?.index ?? 0) - (old.at(-1)?.index ?? 0)
  if (delta) {
    align(old, next, (a, b) => (a.index === b.index || a.index + delta === b.index) && equal(a, b), visit)
    return
  }
  let i = 0, j = 0
  while (i < old.length || j < next.length) {
    const left = old[i]?.index ?? Infinity, right = next[j]?.index ?? Infinity
    visit(left <= right ? old[i++] : undefined, right <= left ? next[j++] : undefined)
  }
}

export function compareRows(before: Row[], after: Row[], visit: (a?: Cell, b?: Cell) => void) {
  pairs(before, after, (a, b) => a.cells.length === b.cells.length &&
    a.cells.every((cell, index) => cell.col === b.cells[index].col && sameValue(cell, b.cells[index])), (old, next) => {
    const cells = (row?: Row) => row?.cells.map(cell => ({ index: cell.col, cell })) ?? []
    pairs(cells(old), cells(next), (a, b) => sameValue(a.cell, b.cell), (a, b) => {
      if (!a || !b || !sameValue(a.cell, b.cell)) visit(a?.cell, b?.cell)
    })
  })
}

export async function compareSheets(before: XlsxWorkbook, after: XlsxWorkbook, annotations: SavedFileSelection[], signal: AbortSignal) {
  const changes = emptyChanges()
  const previous = before.sheetNames, current = after.sheetNames
  for (const name of new Set([...previous, ...current])) {
    signal.throwIfAborted()
    const i = previous.indexOf(name), j = current.indexOf(name)
    if (i < 0 || j < 0) {
      if (i < 0) changes.sheets.added.add(name)
      else changes.sheets.removed.push({ name, index: i })
      changes.count++
      continue
    }
    const [a, b] = await Promise.all([before.getWorksheet(i), after.getWorksheet(j)])
    signal.throwIfAborted()
    const changed: Array<{ row: number; col: number; removed: boolean; annotation?: number }> = []
    compareRows(a.rows, b.rows, (old, next) => {
      const cell = next ?? old
      if (!cell) return
      changes.count++
      if (changed.length < 2000) changed.push({
        row: cell.row, col: cell.col, removed: !next,
        annotation: old && annotationForCell(annotations, name, old.row, old.col),
      })
    })
    if (changed.length) changes.cells.set(name, changed)
    if (!dequal(a.mergeCells, b.mergeCells)) changes.count++
  }
  return changes
}
