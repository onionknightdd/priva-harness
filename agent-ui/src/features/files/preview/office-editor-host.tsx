import * as React from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import type { PreviewFile } from "../model/file.types"
import { OfficeNotice } from "../office-preview/office-feedback"
import { OfficeEditorContext, useOfficeEditors, type OfficeEditorSlot } from "./office-editor-sessions"
import { PreviewRendererBoundary } from "./preview-renderer-boundary"
import { PreviewRequestState } from "./preview-request-state"

const OfficeFileEditor = React.lazy(() =>
  import("./renderers/office-file-editor").then((module) => ({ default: module.OfficeFileEditor }))
)
const noActiveSlot = () => {}

type Session = {
  file: PreviewFile
  slots: OfficeEditorSlot[]
  dirty: boolean
}

function SessionEditor({ session, setDirty }: { session: Session; setDirty: (path: string, dirty: boolean) => void }) {
  // Moving the portal's stable DOM container preserves the engine and its Worker
  // when a drawer, file tab or responsive layout removes the old display slot.
  const [container] = React.useState(() => {
    const element = document.createElement("div")
    element.className = "h-full min-h-0"
    return element
  })
  const slot = session.slots.at(-1)
  React.useLayoutEffect(() => {
    slot?.element.appendChild(container)
    return () => container.remove()
  }, [container, slot])
  const reportDirty = React.useCallback((dirty: boolean) => setDirty(session.file.path, dirty), [session.file.path, setDirty])

  return createPortal(
    <PreviewRendererBoundary>
      <React.Suspense fallback={<PreviewRequestState loading />}>
        <OfficeFileEditor file={session.file} active={Boolean(slot)} onDirtyChange={reportDirty} onSaved={slot?.onSaved ?? noActiveSlot} />
      </React.Suspense>
    </PreviewRendererBoundary>, container,
  )
}

function EditorSessions({ children }: React.PropsWithChildren) {
  const [sessions, setSessions] = React.useState<Session[]>([])
  const attach = React.useCallback((file: PreviewFile, slot: OfficeEditorSlot) => {
    setSessions((current) => {
      const existing = current.find((session) => session.file.path === file.path)
      if (!existing) return [...current, { file, slots: [slot], dirty: false }]
      return current.map((session) => session === existing ? { ...session, slots: [...session.slots, slot] } : session)
    })
    return () => setSessions((current) => current.flatMap((session) => {
      if (session.file.path !== file.path) return [session]
      const slots = session.slots.filter((entry) => entry !== slot)
      return session.dirty || slots.length ? [{ ...session, slots }] : []
    }))
  }, [])
  const discard = React.useCallback((paths: readonly string[]) => {
    setSessions((current) => current.filter((session) => !paths.includes(session.file.path)))
  }, [])
  const setDirty = React.useCallback((path: string, dirty: boolean) => {
    setSessions((current) => {
      const existing = current.find((session) => session.file.path === path)
      if (!existing || existing.dirty === dirty) return current
      if (!dirty && !existing.slots.length) return current.filter((session) => session !== existing)
      return current.map((session) => session === existing ? { ...session, dirty } : session)
    })
  }, [])
  const dirtyPaths = React.useMemo(() => new Set(sessions.filter((session) => session.dirty).map((session) => session.file.path)), [sessions])
  React.useEffect(() => {
    if (!dirtyPaths.size) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener("beforeunload", beforeUnload)
    return () => window.removeEventListener("beforeunload", beforeUnload)
  }, [dirtyPaths.size])
  const value = React.useMemo(() => ({ attach, discard, dirtyPaths }), [attach, discard, dirtyPaths])
  return (
    <OfficeEditorContext.Provider value={value}>
      {children}
      {sessions.map((session) => <SessionEditor key={session.file.path} session={session} setDirty={setDirty} />)}
    </OfficeEditorContext.Provider>
  )
}

export function OfficeEditorHost({ children }: React.PropsWithChildren) {
  // Standalone file panels also run in browser fixtures without the app shell.
  const parent = React.useContext(OfficeEditorContext)
  return parent ? children : <EditorSessions>{children}</EditorSessions>
}

export function OfficeEditorSurface({ file, active, onSaved }: { file: PreviewFile; active: boolean; onSaved?: (file: PreviewFile) => void }) {
  const { attach, dirtyPaths } = useOfficeEditors()
  const { t } = useTranslation()
  const dirty = dirtyPaths.has(file.path)
  const baseline = React.useRef(file.revision)
  React.useLayoutEffect(() => {
    if (!dirty) baseline.current = file.revision
  }, [dirty, file.revision])
  const host = React.useRef<HTMLDivElement>(null)
  const latest = React.useRef({ file, onSaved })
  React.useLayoutEffect(() => { latest.current = { file, onSaved } }, [file, onSaved])
  React.useLayoutEffect(() => {
    if (!active || !host.current) return
    return attach(latest.current.file, { element: host.current, onSaved: () => latest.current.onSaved?.(latest.current.file) })
  }, [active, attach, file.path])
  return <>
    <div ref={host} className="h-full min-h-0" />
    {dirty && file.revision !== baseline.current &&
      <OfficeNotice message={t("filePreview.officeUpdates.pending")} workbook={file.renderKind === "spreadsheet"} />}
  </>
}
