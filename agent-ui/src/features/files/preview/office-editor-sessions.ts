import { createContext, useContext } from "react"
import type { PreviewFile } from "../model/file.types"

export type OfficeEditorSlot = {
  element: HTMLElement
  onSaved: () => void
}

export const OfficeEditorContext = createContext<{
  dirtyPaths: ReadonlySet<string>
  attach: (scope: string, file: PreviewFile, slot: OfficeEditorSlot) => () => void
  discard: (paths: readonly string[]) => void
} | null>(null)

export function useOfficeEditors() {
  const context = useContext(OfficeEditorContext)
  if (!context) throw new Error("Office editor sessions require an OfficeEditorHost")
  return context
}
