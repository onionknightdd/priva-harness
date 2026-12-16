import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { subscribe, type Conversation, type DesktopApp } from "./api"
import { ApplicationView } from "./application-view"
import { DesktopAppContext, type StreamStatus } from "./context"

export function DesktopAppProvider({ children, provider, conversation, show, onClosed }: {
  children: ReactNode; provider?: string | null; conversation?: Conversation; show: () => void; onClosed: (app: DesktopApp) => void
}) {
  const scope = conversation ? conversation.provider + ":" + conversation.sessionId : "standalone"
  const current = useRef(scope)
  current.current = scope
  const [active, setActive] = useState<{ scope: string; app: DesktopApp }>()
  const [computerScope, setComputerScope] = useState<string>()
  const [computerSurface, setComputerSurface] = useState<HTMLDivElement | null>(null)
  const [workspace, setWorkspace] = useState<HTMLDivElement | null>(null)
  const [preview, setPreview] = useState<HTMLCanvasElement | null>(null)
  const [previewActions, setPreviewActions] = useState<HTMLDivElement | null>(null)
  const [status, setStatus] = useState<StreamStatus>("connecting")
  const app = active?.scope === scope ? active.app : undefined
  const receive = useCallback((next: DesktopApp | null) => {
    if (current.current !== scope) return
    setActive(old => {
      if (!next) return undefined
      return old?.scope === scope && old.app.id === next.id ? old : { scope, app: next }
    })
  }, [scope])

  useEffect(() => {
    const target = conversation ?? (provider && { provider })
    if (!target) return
    return subscribe(target, (next, computer) => {
      if (current.current !== scope) return
      setComputerScope(computer ? scope : undefined)
      receive(next)
    })
  }, [conversation, provider, receive, scope])

  const present = useCallback((next: DesktopApp) => {
    if (current.current !== scope) return
    receive(next)
    show()
  }, [scope, receive, show])
  const close = useCallback((closed: DesktopApp, source: "preview" | "workspace") => {
    if (current.current !== scope) return
    setActive(old => old?.app.id === closed.id ? undefined : old)
    if (source === "workspace") onClosed(closed)
  }, [scope, onClosed])
  const value = useMemo(() => ({ app, conversation, show, present, status,
    computer: computerScope === scope, computerSurface, setComputerSurface, workspace: setWorkspace,
    preview: setPreview, previewActions: setPreviewActions }),
    [app, conversation, show, present, status, computerScope, scope, computerSurface])

  return <DesktopAppContext.Provider value={value}>
    {children}
    {app && <ApplicationView key={scope + ":" + app.id} initial={app} conversation={conversation} workspace={workspace} preview={preview}
      previewActions={previewActions} onStatus={setStatus} onClose={close} />}
  </DesktopAppContext.Provider>
}
