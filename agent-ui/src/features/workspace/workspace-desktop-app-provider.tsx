import { useCallback, useMemo, type ReactNode } from "react"
import { useActiveSession } from "@/features/chat-session"
import { useCreativity } from "@/features/creativity-3d/context"
import type { DesktopApp } from "@/features/desktop-app/api"
import { DesktopAppProvider } from "@/features/desktop-app/provider"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { useOpenWorkspaceTab } from "./workspace-files-context"

export function WorkspaceDesktopAppProvider({ children }: { children: ReactNode }) {
  const { runSessionId } = useActiveSession()
  const { runHarnessId } = useHarness()
  const open = useOpenWorkspaceTab()
  const creativity = useCreativity()
  const conversation = useMemo(() => runSessionId && runHarnessId
    ? { provider: runHarnessId, sessionId: runSessionId } : undefined, [runSessionId, runHarnessId])
  const show = useCallback(() => open("application-control"), [open])
  const closed = useCallback((app: DesktopApp) => {
    if (app.projectId && app.sourceId) creativity?.open({ projectId: app.projectId, sessionId: runSessionId,
      space: app.app === "blender" ? "studio" : "cad", selection: { sourceId: app.sourceId } })
  }, [creativity, runSessionId])
  return <DesktopAppProvider provider={runHarnessId} conversation={conversation} show={show} onClosed={closed}>{children}</DesktopAppProvider>
}
