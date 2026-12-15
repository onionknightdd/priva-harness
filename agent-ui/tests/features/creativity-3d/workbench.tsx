import { StrictMode, useCallback, useState } from "react"
import { createRoot } from "react-dom/client"
import { ThemeProvider } from "next-themes"
import "@/index.css"
import i18n from "@/i18n"
import { TooltipProvider } from "@/components/ui/tooltip"
import { DesktopAppProvider } from "@/features/desktop-app/provider"
import { DesktopAppWindow } from "@/features/desktop-app/window"
import { Workbench } from "@/features/creativity-3d/workbench"
import { designTarget, type Reference, type Target } from "@/features/creativity-3d/api"
import { MessageSelectionContent } from "@/features/agent-message/components/message-selection-quote"
import { appendDesignDraft } from "@/features/agent-message/message-select-action"

const params = new URLSearchParams(location.search)
const cwd = params.get("cwd")
if (!cwd) throw new Error("Provide an isolated fixture folder")
const home = { provider: "standalone" as const, cwd }
const id = params.get("projectId")
const path = params.get("file")
const lang = params.get("lang") ?? "zh-CN"
void i18n.changeLanguage(lang)

export function Fixture() {
  const [draft, setDraft] = useState("")
  const [stream, setStream] = useState(false)
  const [visible, setVisible] = useState(true)
  const [target, setTarget] = useState<Target | undefined>(id ? designTarget(Object.fromEntries(params)) : path ? { file: { path, name: path.split("/").pop()! } } : undefined)
  const consume = useCallback(() => setTarget(undefined), [])
  const attach = (item: string | Reference) => setDraft(old => appendDesignDraft(old, item))
  return <ThemeProvider attribute="class" forcedTheme={params.has("dark") ? "dark" : "light"}>
    <TooltipProvider>
      <div className="flex h-dvh w-screen flex-col">
        {params.has("visibility") && <button className="sr-only" data-action="visibility" onClick={() => setVisible(!visible)}>{visible ? "Hide" : "Show"}</button>}
        <DesktopAppProvider show={() => setStream(true)} onClosed={() => setStream(false)}>
          <div className={stream ? "hidden" : "flex min-h-0 flex-1"}>
            <Workbench home={home} visible={visible && !stream} target={target} onConsume={consume} onDraft={attach} />
          </div>
          {stream && visible && <DesktopAppWindow />}
        </DesktopAppProvider>
        {draft && <div data-draft={draft} className="border-t p-2"><MessageSelectionContent content={draft} /></div>}
      </div>
    </TooltipProvider>
  </ThemeProvider>
}
createRoot(document.getElementById("root")!).render(<StrictMode><Fixture /></StrictMode>)
