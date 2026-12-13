import { StrictMode, useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import "@/index.css"
import "@/i18n"
import { SidebarProvider } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ComposerEditor } from "@/features/agent-message/components/composer-editor"
import "@/features/agent-message/components/composer-editor.css"
import { MessageSelectionContent } from "@/features/agent-message/components/message-selection-quote"
import { appendMotionDraft } from "@/features/agent-message/message-select-action"
import { ChatSessionProvider, useActiveSession, useChatSessionActions } from "@/features/chat-session/chat-session-context"
import { DeleteSessionDialog } from "@/features/chat-session/delete-session-dialog"
import { AgentPreferencesProvider } from "@/features/settings/agent-preferences-context"
import { HarnessProvider } from "@/features/sidebar/header/harness-context"
import { MotionWorkbench } from "@/features/workspace/motion/motion-workbench"
import { readMotionReload } from "@/features/workspace/motion/resume"
import { WorkspaceMotionView } from "@/features/workspace/views/workspace-motion-view"
import { WorkspaceFilesProvider, useOpenWorkspaceTab, useWorkspaceTab } from "@/features/workspace/workspace-files-context"
import { useWorkspaceMotion } from "@/features/workspace/workspace-motion-context"
import { WorkspaceMotionProvider } from "@/features/workspace/workspace-motion-provider"
import { deleteSession, type SessionInfo } from "@/lib/api/sandbox-sessions"

const params = new URLSearchParams(location.search)
const cwd = params.get("cwd")
if (!cwd) throw new Error("The fixture needs an isolated workspace")
const sessionId = params.get("sessionId") ?? crypto.randomUUID()
const otherId = params.get("other") ?? crypto.randomUUID()
const session = params.has("standalone") ? { cwd: "", provider: "standalone" as const } : { cwd, provider: "pi", sessionId }
const target = params.get("projectId")
const preview = params.get("preview")
let project = target ? { sessionId, projectId: target } : undefined
const info: SessionInfo = {
  cwd, sessionId, summary: "Test conversation", customTitle: null, firstPrompt: null, lastModified: 0,
  tag: null, tags: [], tagColors: {}, pinned: false, archived: false, runMode: "agent",
}
const root = createRoot(document.getElementById("root")!)
export function ChatWorkbench() {
  const [draft, setDraft] = useState("")
  const [sent, setSent] = useState("")
  const inputRef = useRef<HTMLDivElement>(null)
  const nextId = useRef(sessionId)
  const { bindRunSession, startNewChat, openSession } = useChatSessionActions()
  const { runSessionId } = useActiveSession()
  const { activeTabId, setActiveTabId } = useWorkspaceTab()
  const openTab = useOpenWorkspaceTab()
  const { bindComposer, open } = useWorkspaceMotion()!
  useEffect(() => {
    bindComposer({ sessionId: runSessionId, append: item => setDraft(current => appendMotionDraft(current, item)) })
    return () => bindComposer()
  }, [bindComposer, runSessionId])
  return <>
    {activeTabId === "motion" && <WorkspaceMotionView />}
    {sent && <div data-sent={sent}><MessageSelectionContent content={sent} /></div>}
    <div className="flex items-center gap-2 rounded-xl border p-2" data-draft={draft} data-session={runSessionId} data-tab={activeTabId}>
      <ComposerEditor inputRef={inputRef} draft={draft} placeholder="Message" onChange={setDraft}
        onKeyDown={() => false} onImagesPaste={() => {}} className="min-w-0 flex-1 text-base leading-8" />
      <button type="button" disabled={!draft.trim()} onClick={() => {
        setSent(draft.trim())
        setDraft("")
        bindRunSession(runSessionId ?? nextId.current, { firstPrompt: draft.trim(), cwd: cwd! })
      }}>Send</button>
    </div>
    <div className="flex flex-wrap gap-2">
      <button onClick={() => openTab("motion")}>Video</button>
      <button onClick={() => setActiveTabId("files")}>Files</button>
      <button onClick={() => { nextId.current = otherId; startNewChat(cwd!) }}>New chat</button>
      <button onClick={() => openSession(info)}>Open chat</button>
      <button onClick={() => openSession({ ...info, sessionId: otherId })}>Other chat</button>
      {preview && <button onClick={() => open(preview, sessionId)}>Preview</button>}
    </div>
  </>
}

const render = (visible: boolean) => root.render(
  <StrictMode>
    <TooltipProvider>
      <div className="flex h-dvh flex-col p-2">
        {params.has("delete") ? <DeleteSessionDialog session={info} harness="pi"
          onDismiss={() => root.render("Cancelled")}
          onConfirm={async revision => { await deleteSession("pi", sessionId, revision); root.render("Deleted") }} />
          : params.has("composer") ? <AgentPreferencesProvider><HarnessProvider initialHarness={readMotionReload()?.provider}><ChatSessionProvider>
            <SidebarProvider defaultOpen={false} className="min-h-0! flex-1 flex-col" style={{ width: 374 }}>
              <WorkspaceFilesProvider><WorkspaceMotionProvider><ChatWorkbench /></WorkspaceMotionProvider></WorkspaceFilesProvider>
            </SidebarProvider>
          </ChatSessionProvider></HarnessProvider></AgentPreferencesProvider>
          : <MotionWorkbench session={session} visible={visible} initialPath={cwd} target={project}
            onConsume={() => { project = undefined; render(visible) }} />}
      </div>
    </TooltipProvider>
  </StrictMode>
)
window.addEventListener("motion-visibility", event => render((event as CustomEvent<boolean>).detail))
render(true)
