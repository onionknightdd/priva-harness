import { useDraftStore, useFileScope } from "@/features/drafts/draft-context"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CheckIcon, ChevronDownIcon, CircleAlertIcon, ClapperboardIcon, FolderOpenIcon, HistoryIcon, ImportIcon, LoaderCircleIcon, MessageSquarePlusIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TooltipHint } from "@/components/ui/tooltip"
import { DirectoryPickerDialog } from "@/features/project-directory/directory-picker-dialog"
import { ProjectStart, type NewProject } from "./project-start"
import { ProjectMenu, type ProjectAction, type ProjectChange } from "./project-menu"
import { ExportRecords, VersionRow } from "./motion-records"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { call, exportActive, installedTemplates, localFiles, post, type StandaloneReference, type Detail, type Job, type Project, type ProjectList, type Seat, type Session, type Template, type Version } from "./api"
import type { MotionDraft, MotionTarget } from "../workspace-motion-context"
import { useStudio } from "./use-studio"
import { MotionAnnotations } from "./motion-annotations"
import { forgetMotion, motionBookmark } from "./resume"

type Panel = "new" | "versions" | "exports" | ProjectAction
type Props = {
  session: Session
  initialPath?: string
  visible: boolean
  target?: MotionTarget
  onConsume?: (target: MotionTarget) => void
  onDraft?: (draft: MotionDraft) => void
}
type Versions = { versions: Version[]; nextCursor?: string }

export function MotionWorkbench({ session: home, visible, target, onConsume, onDraft, initialPath }: Props) {
  const drafts = useDraftStore()
  const scope = useFileScope()
  const [session, setSession] = useState(home)
  const [browsing, setBrowsing] = useState(false)
  const standalone = session.provider === "standalone"
  const nextProject = useRef<{ id: string; files: File[] } | null>(null)
  const { t, i18n } = useTranslation()
  const label = (key: string) => t("workspace.motion." + key)
  const [projects, setProjects] = useState<Project[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [seat, setSeat] = useState<Seat | null>(null)
  const [detail, setDetail] = useState<Detail>()
  const [versions, setVersions] = useState<Versions>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState("")
  const [panel, setPanel] = useState<Panel>()
  const pendingImport = useRef<{ id: string; files: File[] } | null>(null)
  const restoreWorkspace = useRef(true)
  const projectId = seat?.project.projectId
  const currentProject = projects.find(p => p.id === projectId)
  const [annotationKey, setAnnotationKey] = useState<string>()
  const annotating = !!seat && !!onDraft && annotationKey === seat.key && visible
  const studio = useStudio(home, session, seat, visible, setError, annotating && !panel && !browsing)
  const projectAction = panel === "rename" || panel === "delete" ? panel : undefined
  const latest = detail?.exports[0]
  const pollingJobId = exportActive(latest) ? latest?.id : undefined
  const show = useRef(0)
  const mediaInput = useRef<HTMLInputElement>(null)
  const { flush, ready, send } = studio
  const deleteBlocked = pollingJobId ? label("deleteExporting")
    : !ready && !studio.detached ? label("opening") : studio.saving ? label("deleteSaving") : undefined

  const perform = useCallback(async (task: () => Promise<void>) => {
    setBusy(true)
    setError("")
    try { await task() }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }, [])

  const loadProjects = useCallback(async (preferred?: string) => {
    const all: Project[] = []
    let cursor: string | undefined
    let selected: string | undefined
    do {
      const page: ProjectList = await call(session, "get_project", { cursor })
      all.push(...page.projects)
      selected = page.selectedProjectId
      cursor = page.nextCursor
    } while (cursor)
    setProjects(all)
    if (preferred && all.some(project => project.id === preferred)) return preferred
    return selected && all.some(project => project.id === selected) ? selected : all[0]?.id
  }, [session])

  const open = useCallback(async (id: string) => {
    const sequence = ++show.current
    const next = await post<Seat>("open", session, { projectId: id })
    if (sequence !== show.current) return
    const url = new URL(next.url)
    url.searchParams.set("lang", i18n.language)
    const saved = motionBookmark(home)
    if (saved?.projectId === id && saved.directory === (standalone ? session.cwd : undefined) && saved.seconds > 0) {
      // Studio consumes this seek as part of its own timeline hydration.
      url.hash = `project/${encodeURIComponent(id)}?v=1&t=${saved.seconds}`
    }
    setDetail(next.project)
    setSeat({ ...next, url: url.href })
    setPanel(undefined)
    pendingImport.current = null
  }, [i18n, session, home, standalone])

  const unload = useCallback(() => {
    ++show.current
    pendingImport.current = null
    setSeat(null)
    setDetail(undefined)
    setVersions(undefined)
  }, [])

  const refresh = useCallback(async (id: string) => {
    const sequence = show.current
    const project = await call<Detail>(session, "get_project", { projectId: id })
    if (sequence === show.current) setDetail(project)
    return project
  }, [session])

  const navigate = useCallback(async (id?: string) => {
    await flush()
    const saved = motionBookmark(home)
    const preferred = saved?.directory === (standalone ? session.cwd : undefined) ? saved?.projectId : undefined
    const [first, data] = await Promise.all([session.cwd ? loadProjects(preferred) : undefined, installedTemplates()])
    setTemplates(data.templates)
    const pending = nextProject.current
    const selected = id ?? pending?.id ?? first
    if (selected) await open(selected)
    else if ("sessionId" in home) forgetMotion(home.provider, home.sessionId)
    if (pending && selected === pending.id && pending.files.length) pendingImport.current = pending
    nextProject.current = null
  }, [session, home, standalone, loadProjects, open, flush])

  const processed = useRef<Props["target"] | null>(null)
  const switchWorkspace = useCallback((next: Session, pending?: { id: string; files: File[] }) => {
    unload()
    setProjects([])
    setPanel(undefined)
    setError("")
    processed.current = null
    nextProject.current = pending ?? null
    setSession(next)
  }, [unload])

  const browse = (directory: string) => {
    setBrowsing(false)
    void perform(async () => {
      await flush()
      if (standalone && directory === session.cwd) return await navigate()
      switchWorkspace({ provider: "standalone", cwd: directory })
    })
  }

  useEffect(() => {
    // Keep the name and project behind a confirmation fixed until it closes.
    if (projectAction || (busy && processed.current !== null)) return
    // On first send, only the empty start screen follows the new session.
    // An explicitly opened directory keeps its editor and playback state.
    if (session !== home && !(standalone && session.cwd) && home.provider !== "standalone") {
      switchWorkspace(home)
      return
    }
    if (!visible || processed.current === target || (!target && processed.current !== null)) return
    processed.current = target
    const saved = restoreWorkspace.current && !target ? motionBookmark(home) : undefined
    restoreWorkspace.current = false
    if (target) onConsume?.(target)
    void perform(async () => {
      if (saved?.directory && "sessionId" in home) {
        const directory = { provider: "standalone" as const, cwd: saved.directory }
        const { exists } = await post<{ exists: boolean }>("exists", directory, { projectId: saved.projectId })
        if (exists) return switchWorkspace(directory)
        forgetMotion(home.provider, home.sessionId)
      }
      if (target && home.provider !== "standalone") {
        const { references } = await post<{ references: StandaloneReference[] }>("references", home, {})
        const ref = references.find(item => item.projectId === target.projectId)
        if (ref ? !standalone || ref.directory !== session.cwd : standalone) {
          await flush()
          switchWorkspace(ref ? { provider: "standalone", cwd: ref.directory } : home, { id: target.projectId, files: [] })
          return
        }
      }
      if (target && target.projectId === projectId) {
        await flush()
        await refresh(target.projectId)
      } else await navigate(target?.projectId)
    })
  }, [visible, session, target, perform, navigate, refresh, projectId, flush, onConsume, projectAction, busy, home, standalone, switchWorkspace])

  useEffect(() => {
    if (visible || busy || panel || error || !seat || !studio.ready || studio.saving) return
    let stopped = false
    const timer = setTimeout(() => {
      void flush().then(() => {
        if (stopped) return
        processed.current = null
        unload()
      }).catch(reason => { if (!stopped) setError(String(reason)) })
    }, 60_000)
    return () => { stopped = true; clearTimeout(timer) }
  }, [visible, busy, panel, error, seat, studio.ready, studio.saving, flush, unload])

  useEffect(() => {
    if (!projectId || !visible || busy || studio.saving) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        if (pollingJobId) {
          const { exportJob } = await call<{ exportJob: Job }>(session, "get_project", { projectId, exportJobId: pollingJobId }, signal)
          if (signal.aborted) return
          setDetail(current => {
            const previous = current?.exports[0]
            if (!current || previous?.id !== pollingJobId || (previous.state === exportJob.state && previous.stage === exportJob.stage)) return current
            return { ...current, exports: [exportJob, ...current.exports.slice(1)] }
          })
        } else {
          const project = await call<Detail>(session, "get_project", { projectId }, signal)
          if (signal.aborted) return
          setDetail(project)
        }
        timer = setTimeout(poll, pollingJobId ? 1500 : 10000)
      } catch (reason) { if (!signal.aborted) setError(String(reason)) }
    }
    timer = setTimeout(poll, pollingJobId ? 1200 : 1500)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [visible, studio.saving, busy, session, projectId, pollingJobId])

  useEffect(() => {
    if (!ready || !pendingImport.current || pendingImport.current.id !== projectId) return
    send("import", { files: pendingImport.current.files })
    pendingImport.current = null
  }, [ready, send, projectId])

  const create = ({ title, templateId, files, directory }: NewProject) => perform(async () => {
    await flush()
    const next = standalone && directory && directory !== session.cwd ? { provider: "standalone" as const, cwd: directory } : session
    if (!next.cwd) throw new Error(label("chooseDirectory"))
    const project = await call<Detail>(next, "create_project", { title, requirements: title, templateId, requestId: crypto.randomUUID() })
    drafts?.remove({ scope, kind: "form", path: "motion-create" })
    if (next !== session) return switchWorkspace(next, { id: project.projectId, files })
    await loadProjects()
    await open(project.projectId)
    if (files.length) pendingImport.current = { id: project.projectId, files }
  })
  const manage = (change: ProjectChange) => perform(async () => {
    if (!seat || !currentProject) return
    let removed: { selectedProjectId: string | null }
    try {
      if ("title" in change) {
        const updated = await post<{ title: string }>("rename", session, {
          key: seat.key, projectId: currentProject.id, expectedTitle: currentProject.title, title: change.title,
        })
        drafts?.remove({ scope, kind: "form", path: "motion-rename:" + currentProject.id })
        setProjects(all => all.map(p => p.id === currentProject.id ? { ...p, title: updated.title } : p))
        setPanel(undefined)
        return
      }
      if (deleteBlocked || busy) return
      removed = await studio.deleteProject(currentProject.title, change.confirmed)
    } catch (reason) {
      if (reason instanceof Error) {
        if (reason.message.startsWith("VERSION_CONFLICT")) {
          setPanel(undefined)
          await loadProjects()
          throw new Error(label("nameChanged"))
        }
        if (reason.message.startsWith("EXPORT_BUSY")) throw new Error(label("deleteExporting"))
        if (reason.message.startsWith("STUDIO_SAVING")) throw new Error(label("deleteSaving"))
      }
      throw reason
    }
    if ("sessionId" in home) forgetMotion(home.provider, home.sessionId)
    unload()
    setPanel(undefined)
    const first = await loadProjects()
    const next = removed.selectedProjectId ?? first
    if (next) await open(next)
  })
  const history = (cursor?: string) => perform(async () => {
    await flush()
    if (!projectId) return
    if (!cursor) await refresh(projectId)
    const page = await call<Versions>(session, "list_versions", { projectId, cursor })
    setVersions(current => cursor && current ? { ...page, versions: [...current.versions, ...page.versions] } : page)
    setPanel("versions")
  })
  const restore = (version: Version) => perform(async () => {
    if (!projectId) return
    await flush()
    const current = versions?.versions.find(item => item.isCurrent)
    if (!current || !detail) return
    await call(session, "restore_version", { projectId, versionId: version.versionId, expectedRevision: detail.revision,
      expectedVersionId: current.versionId, requestId: crypto.randomUUID() })
    await open(projectId)
  })
  const render = () => perform(async () => {
    if (!projectId) return
    await flush()
    const current = await refresh(projectId)
    await call(session, "export_request", { projectId, requestId: crypto.randomUUID(),
      expectedRevision: current.revision, versionId: current.currentVersionId })
    await refresh(projectId)
  })
  const cancel = (job: Job) => perform(async () => {
    if (!projectId) return
    await call(session, "export_cancel", { projectId, requestId: crypto.randomUUID(), jobId: job.id })
    await refresh(projectId)
  })
  const blocked = busy || !studio.ready || studio.saving
  const alert = error && <div role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/5 p-2 text-xs text-destructive">
    <CircleAlertIcon className="size-4 shrink-0" />
    <span className="max-h-20 min-w-0 flex-1 overflow-auto wrap-anywhere">{error}</span>
    <Button variant="outline" size="xs" disabled={busy} onClick={() => {
      if (panel) setError("")
      else void perform(() => navigate(projectId))
    }}>{label(panel ? "close" : "reload")}</Button>
  </div>
  const goHome = standalone && home.provider !== "standalone" ? () => void perform(async () => {
    await flush()
    switchWorkspace(home)
  }) : undefined
  const reference = standalone && currentProject && onDraft ? () => void perform(async () => {
    await flush()
    onDraft({ projectId: currentProject.id, title: currentProject.title, directory: session.cwd })
  }) : undefined
  const start = <ProjectStart templates={templates} busy={busy} onCreate={create}
    directory={standalone ? session.cwd : undefined} initialPath={initialPath}
    onDraft={!standalone && onDraft ? text => {
      onDraft(text)
      setPanel(undefined)
    } : undefined} />
  const saving = studio.saving || !studio.ready
  const opening = seat ? !studio.ready && !studio.detached && !error : busy && (!templates.length || !!projects.length)
  const saveStatus = !studio.ready ? label("opening") : error ? label("attention") : label(studio.saving ? "saving" : "saved")
  const status = latest?.state === "cancelling" ? "cancelling" : latest?.state === "pending" ? "queued"
    : latest?.stage === "verifying" ? "verifying" : "rendering"
  const exportResult = latest?.state === "completed" ? label("completed") : latest?.state === "failed" ? label("failed") : ""
  return <div data-motion-workbench="" className="@container/workbench flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    {seat && <div className="flex shrink-0 items-center gap-1 border-b px-1 py-1.5 @min-[640px]/workbench:px-2">
      <ProjectMenu projects={projects} current={currentProject} busy={busy} action={projectAction}
        standalone={standalone ? session.cwd : undefined} onBrowse={() => setBrowsing(true)}
        onReturn={goHome} onReference={reference}
        deleteBlocked={deleteBlocked} error={error} onChange={manage}
        onPanel={next => { setError(""); setPanel(next) }} onSelect={id => void perform(() => navigate(id))} />
      <span className="mr-auto flex shrink-0 items-center gap-1 text-xs text-muted-foreground" role="status" title={saveStatus}>
        {error ? <CircleAlertIcon className="size-3.5 text-destructive" /> : saving
          ? <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" /> : <CheckIcon className="size-3.5" />}
        <span className="sr-only @min-[448px]/workbench:not-sr-only">{detail && "v" + detail.currentVersionNumber} {saveStatus}</span>
      </span>
      {onDraft && <TooltipHint content={t("filePreview.edit")}><Button variant={annotating ? "secondary" : "ghost"}
        size="icon-sm" disabled={blocked} aria-label={t("filePreview.edit")} aria-pressed={annotating}
        onClick={() => setAnnotationKey(annotating ? undefined : seat.key)}>
        <MessageSquarePlusIcon />
      </Button></TooltipHint>}
      <TooltipHint content={label("import")}><Button variant="ghost" size="sm" className="gap-1.5 px-2"
        onClick={() => mediaInput.current?.click()} aria-label={label("import")} disabled={blocked}>
        <ImportIcon /><span className="hidden @min-[600px]/workbench:inline">{label("import")}</span>
      </Button></TooltipHint>
      <input type="file" hidden multiple ref={mediaInput} accept="image/*,video/*,audio/*" onChange={event => {
        const files = localFiles(event.currentTarget.files)
        event.currentTarget.value = ""
        if (files.length) studio.send("import", { files })
      }} />
      <TooltipHint content={label("versions")}><Button size="icon-sm" variant="ghost" aria-label={label("versions")}
        disabled={blocked} onClick={() => void history()}><HistoryIcon /></Button></TooltipHint>
      <div className="ml-0.5 inline-flex shrink-0 items-center">
        <Button size="sm" className="gap-1.5 rounded-r-none px-2.5" disabled={blocked || !!pollingJobId} onClick={() => void render()}
          aria-label={label("export")}>
          <ClapperboardIcon className="hidden @min-[640px]/workbench:block" />
          <span className="@min-[380px]/workbench:hidden">{label("exportShort")}</span>
          <span className="hidden @min-[380px]/workbench:inline">{label("export")}</span>
        </Button>
        <TooltipHint content={exportResult || label("exports")}><Button size="sm" className="relative rounded-l-none border-l-primary-foreground/25 px-1.5"
          aria-label={label("exports")} onClick={() => setPanel("exports")}>
          <ChevronDownIcon className="size-3.5" />
          {latest?.state === "completed" && <CheckIcon className="absolute -top-1 -right-1 size-3 rounded-full bg-background text-foreground" strokeWidth={3} />}
          {latest?.state === "failed" && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-destructive ring-1 ring-background" />}
        </Button></TooltipHint>
        <span role="status" className="sr-only">{exportResult}</span>
      </div>
    </div>}
    {!panel && alert}
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {seat && !studio.detached && <iframe key={seat.key} title={label("title")} className="h-full w-full flex-1 border-0"
        sandbox="allow-scripts allow-same-origin allow-downloads" referrerPolicy="origin" allow="fullscreen" ref={studio.iframe} src={seat.url} />}
      {annotating && seat && currentProject && onDraft && <MotionAnnotations key={"annotations-" + seat.key} studio={studio} session={session}
        project={currentProject} onDraft={onDraft} onExit={() => setAnnotationKey(undefined)} />}
      {!seat && !!templates.length && !opening && <div className="flex min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="m-auto w-full min-w-0 max-w-lg px-3 py-6 @min-[440px]/workbench:px-7">
          <div className="mb-5 flex flex-wrap items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-muted"><ClapperboardIcon className="size-5" /></span>
            <h2 className="mr-auto text-lg font-semibold tracking-tight">{label("new")}</h2>
            {goHome && <Button size="sm" variant="ghost" disabled={busy} onClick={goHome}>{label("sessionProjects")}</Button>}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setBrowsing(true)}>
              <FolderOpenIcon />{label("openDirectory")}
            </Button>
          </div>
          {start}
        </div>
      </div>}
      {opening && <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 bg-background/80 text-xs">
        <LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" />{label("opening")}
      </div>}
    </div>
    {seat && latest && pollingJobId && <div className="flex shrink-0 items-center gap-2 border-t bg-muted/40 px-2 py-1 text-xs">
      <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" />
      <span role="status" className="min-w-0 flex-1 truncate">{label(status)} · MP4
        {latest.versionId === detail?.currentVersionId && detail && " · v" + detail.currentVersionNumber}</span>
      <Button size="xs" variant="ghost" onClick={() => void cancel(latest)} disabled={busy || latest.state === "cancelling"}><XIcon />{label("cancel")}</Button>
    </div>}
    {browsing && <DirectoryPickerDialog open title={label("openDirectory")} description={label("openHint")}
      initialPath={session.cwd || initialPath || ""} onOpenChange={setBrowsing} onConfirm={browse} />}
    <Dialog open={!!panel && !projectAction} onOpenChange={next => { if (!next) setPanel(undefined) }}>
      <DialogContent className="max-h-[90dvh] gap-4 overflow-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{label(panel ?? "new")}</DialogTitle></DialogHeader>
        {panel && alert}
        {panel === "new" && start}
        {panel === "versions" && <div className="divide-y">
          {versions?.versions.map(item => <VersionRow key={item.versionId} item={item} busy={busy} onRestore={() => void restore(item)} />)}
          {versions?.nextCursor && <Button variant="ghost" disabled={busy} onClick={() => void history(versions.nextCursor)}>{label("more")}</Button>}
        </div>}
        {panel === "exports" && projectId && <ExportRecords jobs={detail?.exports ?? []} session={session} projectId={projectId}
          busy={blocked} onCancel={cancel} onRetry={() => { setPanel(undefined); void render() }} />}
      </DialogContent>
    </Dialog>
  </div>
}
