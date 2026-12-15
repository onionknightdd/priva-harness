import { useCallback, useMemo, useState } from "react"
import { Popover } from "@base-ui/react/popover"

import type { SessionView } from "./session-view"

export type DetailsLayout = "inline" | "popover" | "sheet"

// Keep each conversation's wide-screen preference separate from transient overlays.
export function useSessionDetails(sessionId: string | null, view: SessionView) {
  const [handle] = useState(() => Popover.createHandle())
  const [layout, setLayout] = useState<DetailsLayout>("popover")
  const mode = layout === "inline" && view === "terminal" ? "popover" : layout
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const [overlay, setOverlay] = useState(false)
  const [scope, setScope] = useState({ sessionId, mode, view })
  if (scope.sessionId !== sessionId || scope.mode !== mode || scope.view !== view) {
    setScope({ sessionId, mode, view })
    setOverlay(false)
  }
  const open = Boolean(sessionId && (mode === "inline" ? !collapsed.has(sessionId) : overlay))
  const setOpen = useCallback((next: boolean) => {
    if (!sessionId) return
    if (mode !== "inline") return setOverlay(next)
    setCollapsed((previous) => {
      const updated = new Set(previous)
      if (next) updated.delete(sessionId)
      else updated.add(sessionId)
      return updated
    })
  }, [mode, sessionId])

  return useMemo(() => ({ mode, handle, open, setOpen, setLayout }), [mode, handle, open, setOpen])
}
