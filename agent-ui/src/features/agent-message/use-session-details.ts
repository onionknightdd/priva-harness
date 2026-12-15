import { useCallback, useMemo, useState } from "react"
import { Popover } from "@base-ui/react/popover"

import type { SessionView, SessionViewIdentity } from "./session-view"

export type DetailsLayout = "inline" | "popover" | "sheet"

// Keep each conversation's wide-screen preference separate from transient overlays.
export function useSessionDetails({ chatKey, sessionId }: SessionViewIdentity, view: SessionView) {
  const [handle] = useState(() => Popover.createHandle())
  const [layout, setLayout] = useState<DetailsLayout>("popover")
  const mode = layout === "inline" && view === "terminal" ? "popover" : layout
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  // A sent conversation can be open or manually collapsed before the server assigns its ID.
  const [pendingOpen, setPendingOpen] = useState<boolean | null>(null)
  const start = useCallback(() => setPendingOpen((current) => current ?? true), [])
  const [overlay, setOverlay] = useState(false)
  const [instant, setInstant] = useState(false)
  const [scope, setScope] = useState({ chatKey, sessionId, mode, view })
  if (scope.chatKey !== chatKey || scope.sessionId !== sessionId || scope.mode !== mode || scope.view !== view) {
    const binding = scope.chatKey === chatKey && scope.sessionId === null && sessionId !== null && pendingOpen !== null
    if (binding && !pendingOpen) setCollapsed((previous) => new Set(previous).add(sessionId))
    if (scope.chatKey !== chatKey || scope.sessionId !== sessionId) setPendingOpen(null)
    if (!binding || scope.mode !== mode || scope.view !== view) {
      setOverlay(false)
      setInstant(false)
    }
    setScope({ chatKey, sessionId, mode, view })
  }
  const available = sessionId !== null || pendingOpen !== null
  const inlineOpen = sessionId === null ? pendingOpen === true : !collapsed.has(sessionId)
  const open = available && (mode === "inline" ? inlineOpen : overlay)
  const setOpen = useCallback((next: boolean, keyboard = false) => {
    if (!available) return
    if (mode !== "inline") return setOverlay(next)
    setInstant(keyboard)
    if (sessionId === null) return setPendingOpen(next)
    setCollapsed((previous) => {
      const updated = new Set(previous)
      if (next) updated.delete(sessionId)
      else updated.add(sessionId)
      return updated
    })
  }, [available, mode, sessionId])

  return useMemo(() => ({ mode, handle, available, open, instant, start, setOpen, setLayout }),
    [mode, handle, available, open, instant, start, setOpen])
}
