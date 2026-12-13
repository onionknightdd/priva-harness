import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useActiveSession, useChatSessionActions, useSessionList } from "@/features/chat-session"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { listSessionsForCwd } from "@/lib/api/sandbox-sessions"
import { forgetMotion, markMotionReload, readMotionReload, type MotionReload } from "./motion/resume"
import { useOpenWorkspaceTab, useWorkspaceTab } from "./workspace-files-context"
import { MotionContext, type DraftTarget, type MotionTarget } from "./workspace-motion-context"

// Only subscribe to the session list while completing a page reload. A user
// navigation during startup always wins over the previous page's selection.
function RestoreVideoTab({ home, finish }: { home: MotionReload; finish: () => void }) {
  const { runHarnessId } = useHarness()
  const { runSessionId, conversationKey } = useActiveSession()
  const [initialKey] = useState(conversationKey)
  const { groups, status } = useSessionList()
  const { openSession } = useChatSessionActions()
  const { activeTabId } = useWorkspaceTab()
  const openTab = useOpenWorkspaceTab()
  useEffect(() => {
    if (runSessionId || runHarnessId !== home.provider || conversationKey !== initialKey ||
      (activeTabId && activeTabId !== "motion")) return finish()
    if (status === "loading") return
    if (status !== "ready") return finish()
    const controller = new AbortController()
    const { signal } = controller
    const restore = async () => {
      const group = groups.find(item => item.cwd === home.cwd)
      let session = group?.sessions.find(item => item.sessionId === home.sessionId)
      if (!session && group?.hasMore) {
        let offset = group.sessions.length
        while (!signal.aborted) {
          const page = await listSessionsForCwd(home.provider, home.cwd, { offset, limit: 100, signal })
          session = page.sessions.find(item => item.sessionId === home.sessionId)
          offset += page.sessions.length
          if (session || !page.sessions.length || offset >= page.total) break
        }
      }
      if (signal.aborted) return
      if (session && session.cwd === home.cwd) {
        openSession(session)
        openTab("motion")
      } else forgetMotion(home.provider, home.sessionId)
      finish()
    }
    void restore().catch(error => {
      if (signal.aborted) return
      console.warn("Unable to restore the video session", error)
      finish()
    })
    return () => controller.abort()
  }, [activeTabId, conversationKey, finish, groups, home, initialKey, openSession, openTab, runHarnessId, runSessionId, status])
  return null
}

export function WorkspaceMotionProvider({ children }: { children: ReactNode }) {
  const openTab = useOpenWorkspaceTab()
  const [composer, bindComposer] = useState<DraftTarget>()
  const [target, setTarget] = useState<MotionTarget>()
  const [reload, setReload] = useState<MotionReload>()
  const finishReload = useCallback(() => setReload(undefined), [])
  useEffect(() => {
    const request = readMotionReload()
    if (request) setReload(request)
    markMotionReload()
  }, [])
  const open = useCallback((projectId: string, sessionId: string) => {
    setTarget({ projectId, sessionId })
    openTab("motion")
  }, [openTab])
  // Once handled, a previous preview must not override a later manual selection.
  const consume = useCallback((request: MotionTarget) => {
    setTarget(current => current === request ? undefined : current)
  }, [])
  const value = useMemo(() => ({ target, open, consume, composer, bindComposer }), [target, open, consume, composer])
  return <MotionContext.Provider value={value}>
    {reload && <RestoreVideoTab home={reload} finish={finishReload} />}
    {children}
  </MotionContext.Provider>
}
