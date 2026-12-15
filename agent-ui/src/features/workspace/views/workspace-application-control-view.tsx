import { useLayoutEffect } from "react"
import { useSidebar } from "@/components/ui/sidebar"
import { DesktopAppWindow } from "@/features/desktop-app/window"
import { useWorkspaceTab } from "../workspace-files-context"

export function WorkspaceApplicationControlView() {
  const { activeTabId } = useWorkspaceTab()
  const { open, openMobile, isMobile, maxSidebarWidth, setDefaultSidebarWidth } = useSidebar()
  const visible = activeTabId === "application-control" && (isMobile ? openMobile : open)
  useLayoutEffect(() => {
    if (!visible || isMobile) return
    setDefaultSidebarWidth(Math.min(1152, maxSidebarWidth))
    return () => setDefaultSidebarWidth(0)
  }, [visible, isMobile, maxSidebarWidth, setDefaultSidebarWidth])
  return visible ? <DesktopAppWindow /> : null
}
