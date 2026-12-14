import * as React from "react"
import { AnimatePresence } from "motion/react"
import { useTranslation } from "react-i18next"
import { useFileAssist } from "../element-assist/file-assist-provider"
import type { PreviewFile } from "../model/file.types"
import { readOfficeSource } from "../office-assist/office-source"
import { useOfficeEditors } from "../preview/office-editor-sessions"
import { PreviewRequestState } from "../preview/preview-request-state"
import { OfficeNotice, SheetChangeSummary } from "./office-feedback"
import { packageContentChanged } from "./office-assets"
import { restoreOfficeView } from "./restore-office-view"
import type { OfficeChanges, OfficeLayer, OfficeVersion, OfficeView } from "./office-view"

type Frame = { version: OfficeVersion; view?: OfficeView }
type Content = Awaited<ReturnType<typeof readOfficeSource>>

export function LiveOfficePreview({ file, visible, children }: {
  file: PreviewFile
  visible: boolean
  children: (layer: OfficeLayer) => React.ReactNode
}) {
  const { t } = useTranslation()
  const { dirtyPaths } = useOfficeEditors()
  const assist = useFileAssist()
  const [questionOpen, setQuestionOpen] = React.useState(false)
  const [current, setCurrent] = React.useState<Frame>()
  const [candidate, setCandidate] = React.useState<Frame>()
  const [accepted, setAccepted] = React.useState<string>()
  const [changes, setChanges] = React.useState<OfficeChanges>()
  const [failed, setFailed] = React.useState<{ revision: string; message: string }>()
  const retried = React.useRef<string | null>(null)
  const annotationActive = assist?.activeFile?.id === file.id && assist.enabled
  const blocked = dirtyPaths.has(file.path) || questionOpen || Boolean(annotationActive &&
    (assist.draft || assist.items.length || assist.sending))
  const revision = file.revision!
  const waiting = !!current && accepted !== revision
  const paused = !visible || (waiting && blocked)
  const source = file.renderSource!
  const lastBatch = assist?.lastOfficeBatch
  const error = failed?.revision === revision ? failed.message : undefined

  const fail = React.useCallback((revision: string, reason: unknown) => {
    setFailed({ revision, message: reason instanceof Error ? reason.message : String(reason) })
  }, [])
  // Callbacks retained by a viewer must not retain the previous viewer or its bytes.
  const createVersion = React.useCallback((revision: string, content: Content) => {
    const version: OfficeVersion = {
      ...content, revision,
      ready: view => {
        const ready = (frame?: Frame) => frame?.version === version ? { version, view } : frame
        setCurrent(ready)
        setCandidate(ready)
      },
      failed: reason => fail(revision, reason),
    }
    return version
  }, [fail])

  React.useEffect(() => {
    if (!error || !visible || (current && !waiting)) return
    // A partial write may briefly look like a broken ZIP. Do not keep
    // downloading an invalid file until it changes or connectivity returns.
    const retry = () => {
      retried.current = revision
      setFailed(undefined)
    }
    const timer = retried.current === revision ? undefined : setTimeout(retry, 5000)
    window.addEventListener("online", retry)
    window.addEventListener("focus", retry)
    return () => {
      clearTimeout(timer)
      window.removeEventListener("online", retry)
      window.removeEventListener("focus", retry)
    }
  }, [current, error, revision, visible, waiting])
  React.useEffect(() => {
    if (!changes) return
    const timer = setTimeout(() => setChanges(undefined), 4000)
    return () => clearTimeout(timer)
  }, [changes])

  React.useEffect(() => {
    if (candidate && (candidate.version.revision !== revision || paused || error)) setCandidate(undefined)
  }, [candidate, revision, paused, error])

  React.useEffect(() => {
    if (paused || error || candidate || (current && !waiting)) return
    const controller = new AbortController()
    const load = async () => {
      const url = new URL(source, window.location.href)
      if (current && url.pathname === "/api/sandbox/files/download") url.searchParams.set("officeRevision", revision)
      const content = await readOfficeSource(url.href, controller.signal, t("filePreview.loadFailedDescription"))
      if (controller.signal.aborted) return
      if (current?.version.fileRevision === content.fileRevision) {
        setAccepted(revision)
        return
      }
      const version = createVersion(revision, content)
      if (current?.view) setCandidate({ version })
      else {
        setCurrent({ version })
        setAccepted(revision)
      }
    }
    const timer = setTimeout(() => {
      void load().catch(reason => {
        if (!controller.signal.aborted) fail(revision, reason)
      })
    }, current ? 250 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [candidate, createVersion, current, error, fail, paused, revision, source, t, waiting])

  React.useLayoutEffect(() => {
    if (!candidate?.view || !current?.view || paused || error || candidate.version.revision !== revision) return
    const controller = new AbortController()
    const annotations = lastBatch?.(file.id, current.version.fileRevision) ?? []
    let paint = 0
    void restoreOfficeView({ version: current.version, view: current.view },
      { version: candidate.version, view: candidate.view }, annotations, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return
        const notify = result.count || packageContentChanged(current.version.data, candidate.version.data)
        // The borrowed viewer paints the restored viewport asynchronously.
        paint = requestAnimationFrame(() => {
          paint = requestAnimationFrame(() => {
            setChanges(notify ? result : undefined)
            setCurrent(candidate)
            setCandidate(undefined)
            setAccepted(revision)
          })
        })
      }).catch(reason => {
        if (!controller.signal.aborted) candidate.version.failed(reason)
      })
    return () => { controller.abort(); cancelAnimationFrame(paint) }
  }, [candidate, current, error, file.id, lastBatch, paused, revision])

  if (!current) return <PreviewRequestState loading={!error} error={error} />
  const warning = waiting && blocked ? t("filePreview.officeUpdates.pending")
    : waiting && error ? t("filePreview.officeUpdates.failed")
      : file.watchError ? t("filePreview.officeUpdates.disconnected") : null
  const message = warning ?? (changes?.count ? t("filePreview.officeUpdates.changed", { count: changes.count })
    : changes ? t("filePreview.officeUpdates.updated") : null)
  return (
    <div className="relative h-full min-h-0 overflow-hidden">
      {[current, candidate].map(frame => {
        if (!frame) return null
        const staging = frame !== current
        return <div key={frame.version.fileRevision} inert={staging} aria-hidden={staging || undefined}
          className={staging ? "invisible pointer-events-none absolute inset-0" : "h-full min-h-0"}
          data-office-version={frame.version.fileRevision}>
          {children({ version: frame.version, staging, changes: staging ? undefined : changes, setQuestionOpen })}
        </div>
      })}
      <AnimatePresence>
        {visible && message && <OfficeNotice key={message} message={message}
          workbook={file.renderKind === "spreadsheet"} annotating={annotationActive}>
          {!warning && changes && <SheetChangeSummary key={current.version.fileRevision} sheets={changes.sheets} />}
        </OfficeNotice>}
      </AnimatePresence>
    </div>
  )
}
