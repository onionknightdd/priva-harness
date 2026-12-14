import type { XlsxSheetViewer, XlsxWorkbook } from "@silurus/ooxml/xlsx"
import type { OfficeAssistSurface, OfficeElementBox, OfficeElementLocator } from "../office-assist/office-assist.types"

export type PageItem = {
  group: string
  id?: string
  type: string
  locator: OfficeElementLocator
  boxes: OfficeElementBox[]
  node: Element
}

export type PageView = {
  container: HTMLElement
  viewer: { getScale(): number; setScale(scale: number): void }
  topPage: () => number
  surface: OfficeAssistSurface
  items: () => Promise<PageItem[]>
} & ({ kind: "document"; pageCount: number } | { kind: "presentation"; slideParts: string[] })

export type SheetView = {
  kind: "spreadsheet"
  viewer: Omit<XlsxSheetViewer, "load">
  workbook: XlsxWorkbook
}

export type OfficeView = PageView | SheetView

export type ChangeMark = { removed?: boolean; annotation?: number }
export type SheetChanges = {
  added: Set<string>
  removed: { name: string; index: number }[]
}
export type OfficeChanges = {
  count: number
  regions: (ChangeMark & { box: OfficeElementBox })[]
  cells: Map<string, (ChangeMark & { row: number; col: number })[]>
  sheets: SheetChanges
}

export function emptyChanges(): OfficeChanges {
  return { count: 0, regions: [], cells: new Map(), sheets: { added: new Set(), removed: [] } }
}

export type OfficeVersion = {
  revision: string
  data: ArrayBuffer
  fileRevision: string
  ready: (view: OfficeView) => void
  failed: (error: unknown) => void
}

export type OfficeLayer = {
  version: OfficeVersion
  staging: boolean
  changes?: OfficeChanges
  setQuestionOpen: (open: boolean) => void
}
