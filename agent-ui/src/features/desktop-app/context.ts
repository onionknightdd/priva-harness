import { createContext, useContext } from "react"
import type { Conversation, DesktopApp } from "./api"

export type StreamStatus = "connecting" | "connected" | "disconnected"
export const DesktopAppContext = createContext<{
  conversation?: Conversation
  app?: DesktopApp
  computer: boolean
  computerSurface: HTMLDivElement | null
  setComputerSurface: (surface: HTMLDivElement | null) => void
  status: StreamStatus
  present: (app: DesktopApp) => void
  show: () => void
  preview: (canvas: HTMLCanvasElement | null) => void
  previewActions: (element: HTMLDivElement | null) => void
  workspace: (element: HTMLDivElement | null) => void
} | null>(null)

export function useDesktopApp() {
  const desktop = useContext(DesktopAppContext)
  if (!desktop) throw new Error("DesktopAppProvider required")
  return desktop
}
