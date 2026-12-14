import assert from "node:assert/strict"
import { after, test } from "node:test"
import { JSDOM } from "jsdom"
import { strToU8, zipSync } from "fflate"
import type { Row, XlsxWorkbook } from "@silurus/ooxml/xlsx"
import type { PageItem } from "../../../../src/features/files/office-preview/office-view"
import { comparePages } from "../../../../src/features/files/office-preview/office-diff"
import { compareRows, compareSheets } from "../../../../src/features/files/office-preview/sheet-diff"
import { packageContentChanged } from "../../../../src/features/files/office-preview/office-assets"

const dom = new JSDOM()
after(() => dom.window.close())
function item(text: string, y: number, id?: string, group = "body"): PageItem {
  const node = new dom.window.DOMParser().parseFromString("<p><t>" + text + "</t></p>", "application/xml").documentElement
  return { group, type: "paragraph", boxes: [{ surfaceIndex: 0, x: 0, y, width: 60, height: 12 }],
    locator: { part: "word/document.xml" }, id, node }
}

test("Word reflow and a new paragraph only mark the insertion and retain a reading anchor", () => {
  const a = [item("one", 1), item("two", 22), item("three", 43)]
  const b = [item("one", 1), item("extra", 22), item("two", 43), item("three", 64)]
  b[3].boxes[0].surfaceIndex = 1
  const { changes, matches } = comparePages(a, b, [])
  assert.equal(changes.count, 1)
  assert.equal(changes.regions[0].box, b[1].boxes[0])
  assert.equal(matches.get(a[2].boxes[0]), b[3].boxes[0])
  const removal = comparePages(b, a, []).changes
  assert.equal(removal.count, 1)
  assert.equal(removal.regions[0].removed, true)
})

test("a moved object with a new style is detected only on the correct slide", () => {
  const a = [item("one", 1, "2", "slide1"), item("two", 2, "2", "slide2")]
  const b = [item("one", 1, "2", "slide1"), item("two", 3, "2", "slide2")]
  b[1].node.setAttribute("color", "red")
  const { changes } = comparePages(a, b, [])
  assert.equal(changes.count, 1)
  assert.equal(changes.regions[0].box, b[1].boxes[0])
})

test("a removed shape is never treated as the same object on an unrelated slide", () => {
  const a = item("same", 1, "2", "slide1")
  const b = item("same", 1, "2", "slide2")
  const { changes, matches } = comparePages([a], [b], [])
  assert.equal(matches.size, 0)
  assert.deepEqual(changes.regions.map(region => region.removed), [true, false])
})

test("a global style change triggers an update while ZIP compression and metadata do not", () => {
  const pack = (style: string, author: string, level: 0 | 6) => zipSync({
    "word/document.xml": strToU8("<document>Unchanged</document>"),
    "word/styles.xml": strToU8(style),
    "docProps/core.xml": strToU8(author),
  }, { level }).buffer as ArrayBuffer
  const original = pack("blue", "original", 0)
  assert.equal(packageContentChanged(original, pack("blue", "edited", 6)), false)
  assert.equal(packageContentChanged(original, pack("gold", "original", 0)), true)
})

test("repacking and revision metadata alone create no highlights, a changed linked asset does", () => {
  const a = item("", 1, "1"), b = item("", 2, "1")
  b.node.setAttribute("rsidR", "1234")
  for (const entry of [a, b]) entry.node.setAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "r:embed", "img")
  const first = new Map([["word/document.xml#img", "before"]])
  const next = new Map([["word/document.xml#img", "after"]])
  assert.equal(comparePages([a], [b], [], first, first).changes.count, 0)
  assert.equal(comparePages([a], [b], [], first, next).changes.count, 1)
})

function rows(values: string[][]): Row[] {
  return values.map((items, i) => ({ index: i + 1, height: null,
    cells: items.map((text, j) => ({ row: i + 1, col: j + 1, value: { type: "text", text } })) }))
}
function cells(a: Row[], b: Row[]) {
  const changes: string[] = []
  compareRows(a, b, (old, next) => changes.push(next ? next.row + "," + next.col : "removed " + old?.row + "," + old?.col))
  return changes
}

test("spreadsheets distinguish inserted rows, columns, deletions, cell formulas and formatting", () => {
  const a = rows([["one", "two"], ["three", "four"]])
  const b = rows([["one", "two"], ["mid"], ["three", "four"]])
  assert.deepEqual(cells(a, b), ["2,1"])
  assert.deepEqual(cells(b, a), ["removed 2,1"])
  assert.deepEqual(cells(a, rows([["one", "new", "two"], ["three", "new", "four"]])), ["1,2", "2,2"])
  const c = structuredClone(a)
  c[0].cells[0].formula = "SUM(A3:A5)"
  c[1].cells[1].styleIndex = 2
  assert.deepEqual(cells(a, c), ["1,1", "2,2"])
})

test("sheet changes keep deleted positions, ignore moves and count each new or deleted sheet once", async () => {
  const workbook = (sheetNames: string[], value: string) => ({
    sheetNames,
    async getWorksheet(index: number) {
      const name = sheetNames[index]
      assert.ok(name === "Main" || name === "Totals", "only retained sheets require a cell comparison")
      return { rows: name === "Main" ? rows([[value]]) : [], mergeCells: [] }
    },
  } as XlsxWorkbook)
  const before = workbook(["Main", "Old", "Draft", "Totals"], "one")
  const after = workbook(["New", "Totals", "Main", "Summary"], "two")
  const changes = await compareSheets(before, after, [], new AbortController().signal)
  assert.deepEqual(changes.sheets.added, new Set(["New", "Summary"]))
  assert.deepEqual(changes.sheets.removed, [{ name: "Old", index: 1 }, { name: "Draft", index: 2 }])
  assert.deepEqual([...changes.cells.keys()], ["Main"])
  assert.equal(changes.count, 5)
})
