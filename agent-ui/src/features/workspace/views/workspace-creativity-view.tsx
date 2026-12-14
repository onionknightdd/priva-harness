import { useLayoutEffect, useMemo } from "react"
import { useSidebar } from "@/components/ui/sidebar"
import { useActiveSession } from "@/features/chat-session"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { useCreativity } from "@/features/creativity-3d/context"
import { Workbench } from "@/features/creativity-3d/workbench"
import { useWorkspaceTab } from "../workspace-files-context"

export default function WorkspaceCreativityView() {
  const { conversationKey, runSessionId, runCwd } = useActiveSession()
  const { runHarnessId } = useHarness()
  const { activeTabId } = useWorkspaceTab()
  const { open, isMobile, openMobile, maxSidebarWidth, setDefaultSidebarWidth } = useSidebar()
  const visible = activeTabId === "creativity-3d" && (isMobile ? openMobile : open)
  const navigation = useCreativity()
  // Honour a manually resized workspace. On first use leave the chat beside
  // the model, with room for the inspector on a wide screen.
  useLayoutEffect(() => {
    if (!visible || isMobile) return
    setDefaultSidebarWidth(Math.min(1152, maxSidebarWidth))
    return () => setDefaultSidebarWidth(0)
  }, [visible, isMobile, maxSidebarWidth, setDefaultSidebarWidth])
  const session = useMemo(() => runSessionId && runHarnessId && runCwd
    ? { sessionId: runSessionId, provider: runHarnessId, cwd: runCwd }
    : { provider: "standalone" as const, cwd: runCwd ?? "" }, [runSessionId, runHarnessId, runCwd])
  const target = navigation?.target
  return <Workbench key={conversationKey} home={session} visible={visible} onExpand={navigation?.expand}
    onDraft={navigation?.composer && navigation.composer.sessionId === runSessionId ? draft => {
      navigation.composer?.append(draft)
      navigation.revealChat()
    } : undefined}
    onConsume={navigation?.consume} target={target?.file || target?.sessionId === runSessionId ? target : undefined} />
}
