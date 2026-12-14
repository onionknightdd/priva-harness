import { useEffect, useRef, useState } from "react"
import { FilmIcon, LoaderCircleIcon, PresentationIcon, TriangleAlertIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { CreativityIcon } from "@/features/creativity-3d/creativity-icon"
import { sessionDisplayTitle } from "@/features/sidebar/content/session-projects"
import {
  previewSessionDeletion, SandboxSessionsApiError, type AgentRunHarness, type DeletionPreview, type SessionInfo,
} from "@/lib/api/sandbox-sessions"

export function DeleteSessionDialog({ session, harness, onDismiss, onConfirm }: {
  session: SessionInfo
  harness: AgentRunHarness
  onDismiss: () => void
  onConfirm: (revision: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const label = (key: string) => t("sidebar.projects." + key)
  const cancel = useRef<HTMLButtonElement>(null)
  const [preview, setPreview] = useState<DeletionPreview>()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void previewSessionDeletion(harness, session.sessionId, controller.signal).then(data => {
      if (!controller.signal.aborted) setPreview(data)
    }, reason => {
      if (!controller.signal.aborted) setError(reason instanceof SandboxSessionsApiError && reason.status === 409 ? "deleteBusy" : "deleteCheckFailed")
    })
    return () => controller.abort()
  }, [harness, session.sessionId, attempt])
  const confirm = async () => {
    if (busy || !preview || error) return
    setBusy(true)
    try { await onConfirm(preview.revision) }
    catch (reason) {
      setError(reason instanceof SandboxSessionsApiError && reason.status === 409 ? "deleteChanged" : "deleteFailed")
      setBusy(false)
      setPreview(undefined)
    }
  }
  const title = sessionDisplayTitle(session, label("untitledSession"))
  const hasResources = preview && (preview.videoData || !!preview.designs?.length || preview.boards.length > 0)
  const spinner = <LoaderCircleIcon aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
  return <AlertDialog open onOpenChange={next => { if (!next && !busy) onDismiss() }}>
    <AlertDialogContent initialFocus={cancel}
      className="max-h-[90dvh] w-[calc(100%-2rem)] gap-5 overflow-auto data-[size=default]:max-w-md data-[size=default]:sm:max-w-md">
      <AlertDialogHeader className="min-w-0 place-items-start gap-3 text-left">
        <AlertDialogTitle className="flex min-w-0 items-start gap-2">
          <TriangleAlertIcon aria-hidden className="mt-1 size-5 shrink-0 text-destructive" />
          <span className="line-clamp-3 min-w-0 wrap-anywhere">{t("sidebar.projects.deleteTitle", { name: title })}</span>
        </AlertDialogTitle>
        <AlertDialogDescription render={<div />} className="grid w-full min-w-0 gap-3 text-pretty">
          {error ? <p role="alert" className="text-destructive">{label(error)}</p>
            : !preview ? <p role="status" className="flex items-center gap-2">{spinner}{label("deleteChecking")}</p>
            : <>
              <p>{label(hasResources ? "deleteIncludes" : "deleteOnly")}</p>
              {hasResources && <div className="grid min-w-0 gap-3 rounded-lg border bg-muted/40 p-3 text-xs">
                {!!preview.designs?.length && <section className="grid min-w-0 gap-1">
                  <h3 className="flex items-center gap-2 font-medium text-foreground"><CreativityIcon className="size-4" />
                    {t("creativity.projects")} · {preview.designs.length}</h3>
                  {preview.designs.map(item => <p className="wrap-anywhere text-foreground" key={item.id}>{item.title}</p>)}
                </section>}
                {preview.videoData && <section className="grid min-w-0 gap-1">
                  <h3 className="flex items-center gap-2 font-medium text-foreground"><FilmIcon className="size-4" />
                    {label("deleteVideo")}{preview.projects.length > 0 && " · " + preview.projects.length}</h3>
                  {preview.projects.map(item => <p className="wrap-anywhere text-foreground" key={item.id}>{item.title}</p>)}
                  <p>{label("deleteMedia")}</p>
                </section>}
                {!!preview.boards.length && <section className="grid min-w-0 gap-1">
                  <h3 className="flex items-center gap-2 font-medium text-foreground"><PresentationIcon className="size-4" />
                    {label("deleteBoards")} · {preview.boards.length}</h3>
                  {preview.boards.map(name => <p className="wrap-anywhere" key={name}>{name}</p>)}
                </section>}
              </div>}
              {!!preview.designReferences?.length && <p className="wrap-anywhere">{t("creativity.keep", { names: preview.designReferences.join(" · ") })}</p>}
              {!!preview.references.length && <p className="wrap-anywhere">{t("sidebar.projects.keepReferences", { names: preview.references.join(" · ") })}</p>}
              {preview.sharedBoards && <p>{label("keepBoards")}</p>}
              {(hasResources || !!preview.references.length) && <p>{label("deleteKeep")}</p>}
            </>}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter className="flex-row flex-wrap justify-end">
        <AlertDialogCancel ref={cancel} disabled={busy}>{label("deleteCancel")}</AlertDialogCancel>
        {error ? <Button variant="outline" onClick={() => { setError(""); setAttempt(a => a + 1) }}>{label("deleteRetry")}</Button>
          : <AlertDialogAction variant="destructive" disabled={!preview || busy} onClick={() => void confirm()}>
            {busy && spinner}{label("deletePermanent")}
          </AlertDialogAction>}
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}
