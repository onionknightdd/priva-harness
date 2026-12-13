import { useMemo } from "react"
import { useSidebar } from "@/components/ui/sidebar"
import { useActiveSession } from "@/features/chat-session"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { useWorkspaceTab } from "../workspace-files-context"
import { useWorkspaceMotion } from "../workspace-motion-context"
import { MotionWorkbench } from "../motion/motion-workbench"

export function WorkspaceMotionView() {
  const { conversationKey, runSessionId, runCwd } = useActiveSession()
  const { runHarnessId } = useHarness()
  const { activeTabId } = useWorkspaceTab()
  const { open, isMobile, openMobile, setOpenMobile } = useSidebar()
  const visible = activeTabId === "motion" && (isMobile ? openMobile : open)
  const navigation = useWorkspaceMotion()
  const session = useMemo(() => runSessionId && runHarnessId && runCwd
    ? { sessionId: runSessionId, provider: runHarnessId, cwd: runCwd }
    : { provider: "standalone" as const, cwd: "" }, [runSessionId, runHarnessId, runCwd])
  return <MotionWorkbench key={conversationKey} session={session} visible={visible} initialPath={runCwd}
    onDraft={navigation?.composer?.sessionId === runSessionId ? draft => {
      navigation.composer?.append(draft)
      if (isMobile) setOpenMobile(false)
    } : undefined}
    onConsume={navigation?.consume}
    target={navigation?.target?.sessionId === runSessionId ? navigation.target : undefined} />
}
