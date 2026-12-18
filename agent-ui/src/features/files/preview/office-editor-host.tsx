import * as React from "react"
import { createPortal } from "react-dom"
import { FileScope, useDraftStore, useFileScope } from "@/features/drafts/draft-context"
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
  id: string
  scope: string
  file: PreviewFile
  slots: OfficeEditorSlot[]
  dirty: boolean
}

function SessionEditor({ session, setDirty, onRelease }: {
  session: Session; setDirty: (path: string, dirty: boolean) => void; onRelease?: () => void
}) {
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
  const reportDirty = React.useCallback((dirty: boolean) => setDirty(session.id, dirty), [session.id, setDirty])

  return createPortal(
    <PreviewRendererBoundary>
      <React.Suspense fallback={<PreviewRequestState loading />}>
        <FileScope.Provider value={session.scope}><OfficeFileEditor file={session.file} active={Boolean(slot)} onDirtyChange={reportDirty}
          onRelease={onRelease} onSaved={slot?.onSaved ?? noActiveSlot} /></FileScope.Provider>
      </React.Suspense>
    </PreviewRendererBoundary>, container,
  )
}

export function EditorSessions({ children }: React.PropsWithChildren) {
  const [sessions, setSessions] = React.useState<Session[]>([])
  const attach = React.useCallback((scope: string, file: PreviewFile, slot: OfficeEditorSlot) => {
    const id = JSON.stringify([scope, file.path])
    setSessions((current) => {
      const existing = current.find((session) => session.id === id)
      if (!existing) return [...current, { id, scope, file, slots: [slot], dirty: false }]
      return [...current.filter(session => session !== existing), { ...existing, slots: [...existing.slots, slot] }]
    })
    return () => setSessions((current) => current.flatMap((session) => {
      if (session.id !== id) return [session]
      const slots = session.slots.filter((entry) => entry !== slot)
      return session.dirty || slots.length ? [{ ...session, slots }] : []
    }))
  }, [])
  const discard = React.useCallback((paths: readonly string[]) => {
    setSessions((current) => current.filter((session) => !paths.includes(session.id)))
  }, [])
  const setDirty = React.useCallback((path: string, dirty: boolean) => {
    setSessions((current) => {
      const existing = current.find((session) => session.id === path)
      if (!existing || existing.dirty === dirty) return current
      if (!dirty && !existing.slots.length) return current.filter((session) => session !== existing)
      return current.map((session) => session === existing ? { ...session, dirty } : session)
    })
  }, [])
  const dirtyPaths = React.useMemo(() => new Set(sessions.filter((session) => session.dirty).map((session) => session.id)), [sessions])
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
      {sessions.map((session, index) => {
        // Keep the two most recent editors warm. Older or large hidden documents
        // may release their worker only after their exact snapshot is acknowledged.
        const cold = index < sessions.length - 2 || (session.file.size ?? 0) >= 32 * 1024 * 1024
        const release = cold && !session.slots.length
          ? () => setSessions(current => current.filter(item => item !== session)) : undefined
        return <SessionEditor key={session.id} session={session} setDirty={setDirty} onRelease={release} />
      })}
    </OfficeEditorContext.Provider>
  )
}

export function OfficeEditorHost({ children }: React.PropsWithChildren) {
  // Standalone file panels also run in browser fixtures without the app shell.
  const parent = React.useContext(OfficeEditorContext)
  return parent ? <ScopedEditors>{children}</ScopedEditors> : <EditorSessions><ScopedEditors>{children}</ScopedEditors></EditorSessions>
}

function ScopedEditors({ children }: React.PropsWithChildren) {
  const { dirtyPaths, attach, discard } = useOfficeEditors()
  const scope = useFileScope()
  const store = useDraftStore()
  const value = React.useMemo(() => ({
    attach,
    dirtyPaths: new Set([...dirtyPaths].flatMap(id => {
      const [owner, path] = JSON.parse(id) as [string, string]
      return owner === scope ? [path] : []
    })),
    discard: (paths: readonly string[]) => {
      discard(paths.map(path => JSON.stringify([scope, path])))
      for (const path of paths) store?.remove({ scope, kind: "office", path })
    },
  }), [scope, dirtyPaths, attach, discard, store])
  return <OfficeEditorContext.Provider value={value}>{children}</OfficeEditorContext.Provider>
}

export function OfficeEditorSurface({ file, active, onSaved }: { file: PreviewFile; active: boolean; onSaved?: (file: PreviewFile) => void }) {
  const scope = useFileScope()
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
    return attach(scope, latest.current.file, { element: host.current, onSaved: () => latest.current.onSaved?.(latest.current.file) })
  }, [scope, active, attach, file.path])
  return <>
    <div ref={host} className="h-full min-h-0" />
    {dirty && file.revision !== baseline.current &&
      <OfficeNotice message={t("filePreview.officeUpdates.pending")} workbook={file.renderKind === "spreadsheet"} />}
  </>
}
