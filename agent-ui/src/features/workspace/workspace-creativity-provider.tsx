import { useCallback, useMemo, useRef, useState, type ReactNode } from "react"
import { useSidebar } from "@/components/ui/sidebar"
import { CreativityContext, type Composer } from "@/features/creativity-3d/context"
import type { Target } from "@/features/creativity-3d/api"
import { useOpenWorkspaceTab } from "./workspace-files-context"

export function WorkspaceCreativityProvider({ children, maximized, onMaximize, onShowChat }: {
  children: ReactNode; maximized: boolean; onMaximize: (value: boolean) => void; onShowChat?: () => void
}) {
  const openTab = useOpenWorkspaceTab()
  const { isMobile, setOpenMobile } = useSidebar()
  const [composer, bindComposer] = useState<Composer>()
  const [target, setTarget] = useState<Target>()
  const current = useRef(maximized)
  current.current = maximized
  const open = useCallback((target: Target) => {
    setTarget(target)
    openTab("creativity-3d")
  }, [openTab])
  const consume = useCallback((target: Target) => setTarget(value => value === target ? undefined : value), [])
  const expand = useCallback(() => {
    const previous = current.current
    if (!isMobile) onMaximize(true)
    return () => onMaximize(previous)
  }, [onMaximize, isMobile])
  const revealChat = useCallback(() => {
    onMaximize(false)
    onShowChat?.()
    if (isMobile) setOpenMobile(false)
  }, [isMobile, onMaximize, onShowChat, setOpenMobile])
  const value = useMemo(() => ({ open, target, consume, composer, bindComposer, expand, revealChat }), [open, target, consume, composer, expand, revealChat])
  return <CreativityContext.Provider value={value}>{children}</CreativityContext.Provider>
}
