import { createContext } from "react"
import type { BoardOperation } from "./whiteboard-model"

export type BoardInput = { key: string; original: string; text: string }

export const WhiteboardEditContext = createContext<{
  disabled: boolean
  restored?: BoardInput
  remember?(input: BoardInput): void
  cancel?(): void
  write(ops: BoardOperation[]): void
  tableCell(id: string, row: number, column: number, text: string): void
}>({ disabled: true, write() {}, tableCell() {} })
