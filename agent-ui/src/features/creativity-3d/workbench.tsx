import { useRecordDraft } from "@/features/drafts/use-record-draft"
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react"
import { AlertCircleIcon, ArrowUpRightIcon, CameraIcon, CheckIcon, ChevronRightIcon, FolderOpenIcon, ImportIcon,
  LayersIcon, LoaderCircleIcon, MessageSquarePlusIcon, PencilRulerIcon, PlusIcon, RefreshCwIcon, XIcon } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Button } from "@/components/ui/button"
import { EASE_OUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import { activeSource, firstSelection, referenceFor, sameSelection, type ImportFile, type Reference, type Selection,
  type Source, type Space, type Target, type Tool, type Workspace } from "./api"
import { Action } from "@/components/workspace-controls"
import { Header, type DialogName } from "./controls"
import { CreativityIcon } from "./creativity-icon"
import { ProjectDialog } from "./dialogs"
import { Inspector } from "./inspector"
import { useLabels } from "./labels"
import { useDesktopApp } from "@/features/desktop-app/context"
import { openNative } from "./native-api"
import { Stage } from "./stage"
import { useProject, type ProjectController } from "./use-project"
import type { LocalEdit, Viewport } from "./viewport"

type Props = {
  home: Workspace
  visible: boolean
  target?: Target
  onConsume?: (target: Target) => void
  onDraft?: (item: string | Reference) => void
}

function Start({ studio, onDraft, onDialog, space }: { studio: ProjectController; onDraft?: Props["onDraft"]; onDialog: (name: DialogName) => void; space: Space }) {
  const { label } = useLabels()
  const { project, pending, session, catalog } = studio
  const ready = !!catalog.engines.length
  const items = [
    { id: "import", Icon: ImportIcon, text: label("import"), hint: "GLB · STEP · STL" },
    { id: "studio", Icon: LayersIcon, text: label("newScene"), hint: "Blender" },
    { id: "cad", Icon: PencilRulerIcon, text: label("newPart"), hint: "FreeCAD" },
  ] as const
  return <div className="relative grid min-h-0 flex-1 overflow-auto bg-muted/40 px-5 py-8">
    <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(var(--muted-foreground)_0.6px,transparent_0.9px)] bg-size-[22px_22px] opacity-15" />
    <div className="relative m-auto flex w-full max-w-xl flex-col items-center justify-center gap-6 text-center">
      <div className="flex flex-col items-center gap-2">
        <CreativityIcon size={36} className="mb-2" />
        <h2 className="text-xl font-semibold tracking-tight">{label(project ? "empty" : "start")}</h2>
        <p className="max-w-sm text-sm leading-6 text-muted-foreground">{label("intro")}</p>
      </div>
      <div className="grid w-full grid-cols-1 gap-2 @min-[530px]/workbench:grid-cols-3">
        {items.map(({ id, Icon, text, hint }) => <Button key={id} data-action={"start-" + id} variant="outline"
          className={cn("h-auto min-h-16 justify-start gap-3 rounded-xl px-4 py-5 text-left @min-[530px]/workbench:flex-col @min-[530px]/workbench:items-start",
            space === id && "border-foreground/40")} disabled={pending || id !== "import" && !!session.cwd && !ready}
          onClick={() => onDialog(project && id !== "import" ? id === "cad" ? "newPart" : "newScene" : id)}>
          <Icon strokeWidth={1.6} className="size-5" />
          <span className="grid gap-1">{text}<span className="text-xs font-normal text-muted-foreground">{hint}</span></span>
          <ChevronRightIcon className="ml-auto text-muted-foreground @min-[530px]/workbench:hidden" />
        </Button>)}
      </div>
      <div className="flex flex-wrap justify-center gap-1">
        <Button variant="ghost" className="text-[13px]" onClick={() => onDraft ? onDraft(label("promptText")) : studio.setError(label("pluginHint"))}>
          <MessageSquarePlusIcon />{label("prompt")}
        </Button>
        <Button variant="ghost" disabled={pending || !!session.cwd && !ready} className="text-[13px]" data-action="start-sample" onClick={() => onDialog("sample")}>
          <CameraIcon />{label("sample")} · Pocket 01
        </Button>
      </div>
      <Button size="sm" variant="ghost" className="max-w-full gap-2 text-xs text-muted-foreground" onClick={() => onDialog("directory")}>
        <FolderOpenIcon /><span className="truncate">{session.cwd || label("choose")}</span>
      </Button>
      {!pending && session.cwd && !ready && <p className="max-w-sm text-xs leading-5 text-muted-foreground">{label("engineOffline")}</p>}
    </div>
  </div>
}

function valid(sources: Source[], pick: Selection) {
  const part = activeSource(sources, pick)
  return part && (!pick.objectId || part.objects?.some(o => o.id === pick.objectId)) && (!pick.featureId || part.design?.holes.some(h => h.id === pick.featureId))
}

export function Workbench({ home, visible, target, onConsume, onDraft }: Props) {
  const desktop = useDesktopApp()
  const [launching, setLaunching] = useState(false)
  const [local, setLocal] = useState<LocalEdit>()
  const studio = useProject(home, visible, launching || local ? undefined : target, onConsume)
  const { project, error, setError, pending, session, job, focus, setFocus, compare, before } = studio
  const { label, selected, changeTitle } = useLabels()
  const reduced = useReducedMotion()
  const host = useRef<HTMLDivElement>(null)
  const viewport = useRef<Viewport | undefined>(undefined)
  const [width, setWidth] = useState(0)
  const [space, setSpace] = useState<Space>("viewer")
  const [picks, setPicks] = useState<Selection[]>([])
  const [tool, setTool] = useState<Tool>("select")
  const [hidden, setHidden] = useState<string[]>([])
  const [panel, setPanel] = useState<"history" | "details" | "closed">()
  const [expanded, setExpanded] = useState(false)
  const [file, setFile] = useState<ImportFile>()
  const [dialog, setDialog] = useState<DialogName>()
  const [queuedDialog, setQueuedDialog] = useState<DialogName>()
  const previousId = useRef<string | undefined>(undefined)
  const savedPicks = useRef<Selection[]>([])
  const oldDigest = useRef("")
  const narrow = width < 1012, mobile = width < 640, compact = width < 720
  const inspector = panel === "history" || panel === "details" || !narrow && panel === undefined
  const draft = project?.draft
  const sources = (compare ? (before ? compare : project?.head) : draft ?? project?.head)?.sources
  const source = activeSource(sources ?? [], picks[0])
  const isCad = space === "cad" && source?.engine === "freecad"
  const shown = useMemo(() => isCad && source ? [source] : sources ?? [], [isCad, source, sources])
  const digest = sources?.map(s => s.preview.digest).join(".")
  const key = project?.projectId
  const active = visible
  const blocked = pending || launching
  const guardPreview = useCallback(() => {
    if (!local) return false
    setPanel("details")
    setError(label("pendingEdit"))
    return true
  }, [local, setError, label])
  const recovery = useRecordDraft<{ local: LocalEdit; picks: Selection[]; space: Space; tool: Tool }>("design",
    key && JSON.stringify([session.cwd, key]), (value, changed) => {
      if (changed) { setError(label("stale")); return }
      setLocal(value.local); setPicks(value.picks); setSpace(value.space); setTool(value.tool); setPanel("details")
    }, { base: project?.draft?.id ?? project?.head.id })
  const editLocal = useCallback((edit?: LocalEdit) => {
    if (edit) recovery.save({ local: edit, picks, space, tool })
    else recovery.clear()
    setLocal(edit)
    setError("")
  }, [setError, picks, space, tool, recovery])

  const onDialog = useCallback((name: DialogName) => {
    if (guardPreview()) return
    setError("")
    if (name !== "directory" && !session.cwd) { setQueuedDialog(name); setDialog("directory") }
    else setDialog(name)
  }, [session.cwd, setError, guardPreview])

  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const update = () => { if (el.clientWidth) setWidth(el.clientWidth) }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    update()
    return () => observer.disconnect()
  }, [])
  useEffect(() => { setPanel(undefined); setExpanded(false) }, [mobile, narrow])
  useEffect(() => {
    if (queuedDialog && session.cwd && !pending) {
      setDialog(queuedDialog)
      setQueuedDialog(undefined)
    }
  }, [queuedDialog, pending, session.cwd])
  useLayoutEffect(() => {
    if (!sources || !project) return
    if (previousId.current !== key) {
      previousId.current = key
      setHidden([])
      setLocal(undefined)
      setTool("select")
      setSpace("viewer")
      savedPicks.current = []
      const first = firstSelection(sources, "viewer")
      setPicks(first ? [first] : [])
    } else if (digest !== oldDigest.current) {
      setLocal(undefined)
      setPicks(current => {
        const remaining = current.filter(p => valid(sources, p)).map(p => ({ ...p, anchor: undefined }))
        const first = firstSelection(sources, space)
        return remaining.length ? remaining : first ? [first] : []
      })
    }
    oldDigest.current = digest ?? ""
  }, [key, sources, project, digest, space])

  const chooseSpace = useCallback((next: Space, specific?: Selection, list = sources ?? []) => {
    if (launching || guardPreview()) return
    const part = next === "studio" ? "blender" : next === "cad" ? "freecad" : null
    let nextPick = specific && valid(list, specific) ? specific : undefined
    if (next === "cad" && space !== "cad") savedPicks.current = picks
    if (!nextPick && space === "cad" && next !== "cad" && savedPicks.current.length && valid(list, savedPicks.current[0])) nextPick = savedPicks.current[0]
    if (!nextPick && part && source?.engine === part && (part !== "blender" || picks[0]?.objectId)) nextPick = picks[0]
    if (part && (!nextPick || activeSource(list, nextPick)?.engine !== part)) nextPick = firstSelection(list, next)
    if (nextPick) setPicks([nextPick])
    setTool("select")
    setSpace(next)
    if (panel === "history") setPanel(undefined)
    if (mobile && next === "cad") setPanel("details")
  }, [launching, guardPreview, mobile, panel, picks, source, sources, space])

  const pick = (next: Selection, additive = false) => {
    if (guardPreview()) return
    setPicks(old => additive ? old.some(p => sameSelection(p, next)) ? old.filter(p => !sameSelection(p, next)) : [next, ...old] : [next])
    if (tool === "dimensions" && next.featureId) setTool("select")
    if (narrow && (space !== "viewer" || mobile)) setPanel("details")
    setError("")
  }
  const changeTool = (next: Tool) => {
    if (["move", "scale", "rotate", "material"].includes(next) && (!source?.objects || !picks[0]?.objectId || picks.length > 1 && next !== "material")) {
      setError(label("selectMesh"))
      setPanel("details")
      return
    }
    if (["hole", "dimensions"].includes(next) && !source?.design) {
      setError(label("selectSource"))
      setPanel("details")
      return
    }
    if (["move", "scale", "rotate", "material", "hole", "dimensions"].includes(next)) setPanel("details")
    if (next === "hole" && source?.design && !picks[0]?.featureId) {
      const hole = source.design.holes[0]
      if (hole) setPicks([{ sourceId: source.id, featureId: hole.id }])
    }
    setTool(next)
  }
  const attach = () => {
    if (!onDraft) { setError(label("pluginHint")); return }
    if (guardPreview()) return
    if (draft) { setError(label("unsaved")); return }
    if (!project || !picks.length || compare) { setError(label("choosePart")); return }
    for (const item of picks) {
      const part = activeSource(project.head.sources, item)
      if (part) onDraft(referenceFor(session, project, item, selected(part, item)))
    }
  }
  const launch = async (part: Source) => {
    if (blocked || guardPreview()) return
    setError("")
    setLaunching(true)
    try { desktop.present(await openNative(studio, part, desktop.conversation)) } catch (error) { studio.onError(error) } finally { setLaunching(false) }
  }
  const showTarget = useEffectEvent((next: Target) => {
    if (next.file) { setFile(next.file); onDialog("import"); return }
    if (next.projectId !== key || !sources) return
    if (next.selection && !valid(sources, next.selection)) { setError(label("stale")); return }
    chooseSpace(next.space ?? "viewer", next.selection)
  })
  useEffect(() => {
    if (!focus || blocked) return
    showTarget(focus)
    setFocus(undefined)
  }, [focus, blocked, setFocus])

  const toggleHidden = (ids: string[]) => {
    setHidden(old => ids.every(id => old.includes(id)) ? old.filter(id => !ids.includes(id)) : [...new Set([...old, ...ids])])
  }
  const panelFor = (history: boolean) => {
    const name = history ? "history" : "details"
    setPanel(inspector && (panel ?? "details") === name ? history && !narrow ? "details" : "closed" : name)
  }
  const close = () => { setDialog(undefined); setFile(undefined); setError("") }
  const visibleError = error && !dialog
  const conflict = error.includes("VERSION_CONFLICT")
  const progress = job?.phase === "queued" ? "queued" : job?.phase === "validating" ? "validating" : job?.phase === "publishing" ? "publishing" : "running"
  const editable = !!sources?.length && (space === "viewer" || sources.some(part => part.engine === (space === "studio" ? "blender" : "freecad")))
  const scene = !!project && !!sources?.length
  return <div ref={host} data-creativity="" data-space={space} data-project={project?.projectId}
    className="@container/workbench relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
    <Header studio={studio} space={space} onSpace={chooseSpace} onDialog={onDialog}
      mobile={mobile} compact={width < 875} inspector={inspector} onPanel={panelFor} native={launching} local={!!local} />
    <div className={cn("relative flex min-h-0 min-w-0 flex-1", mobile && "flex-col")}>
      {scene ? <>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" inert={launching}>
          {compare && <div className="flex shrink-0 items-center justify-center gap-2 border-b bg-muted/40 p-2 text-xs">
            <Button size="sm" variant={before ? "default" : "outline"} onClick={() => studio.setBefore(true)}>{label("before")} · v{compare.id === project.head.id ? project.head.revision : compare.revision}</Button>
            <Button size="sm" variant={!before ? "default" : "outline"} onClick={() => studio.setBefore(false)}>{label("after")} · v{project.head.revision}</Button>
            <Action label={label("close")} icon={XIcon} onClick={studio.stopCompare} />
          </div>}
          <Stage studio={studio} space={space} picks={picks} source={source} sources={shown} active={active} compact={compact} mobile={mobile} narrow={narrow}
            hidden={hidden} onHidden={setHidden} tool={tool} onTool={changeTool} onPick={pick} isCad={isCad} local={local} onLocal={editLocal}
            viewport={viewport} onReference={attach} onNative={part => void launch(part)} />
          {!editable && <div className="absolute inset-x-0 top-16 flex justify-center">
            <Button variant="outline" size="sm" disabled={!studio.catalog.engines.length} onClick={() => onDialog(space === "cad" ? "newPart" : "newScene")}>
              <PlusIcon />{label(space === "cad" ? "newPart" : "newScene")}
            </Button>
          </div>}
          {!!draft && !compare && !inspector && <div className="flex flex-wrap items-center gap-1 border-t px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{draft.changes.map(changeTitle).join(" · ")}</span>
            <Button size="sm" variant="ghost" disabled={pending || !!local} onClick={() => onDialog("discard")}>{label("discard")}</Button>
            <Button size="sm" data-action="apply" disabled={pending || !!local} onClick={() => void studio.commit()}><CheckIcon />{label("apply")}</Button>
          </div>}
        </div>
        {inspector && !launching && <Inspector studio={studio} source={source} sources={space === "cad" && isCad ? sources.filter(s => s.engine === "freecad") : sources} picks={picks} space={space} tool={tool}
          narrow={narrow} mobile={mobile} history={panel === "history"} expanded={expanded} toggle={() => setExpanded(!expanded)}
          onHide={toggleHidden} hidden={hidden} onPick={pick} onSpace={chooseSpace} onTool={changeTool} onReference={attach}
          onClose={() => setPanel(panel === "history" && !narrow ? "details" : "closed")} onDialog={onDialog} local={local} onLocal={editLocal} />}
      </> : pending ? <div className="grid flex-1 place-items-center"><LoaderCircleIcon className="animate-spin text-muted-foreground motion-reduce:animate-none" /></div>
        : <Start studio={studio} onDraft={onDraft} onDialog={onDialog} space={space} />}
    </div>
    <AnimatePresence>
      {(visibleError || (job || launching) && !dialog) && <motion.div key={visibleError ? "error" : "busy"} role={visibleError ? "alert" : "status"}
        className={cn("z-30 flex shrink-0 items-center gap-2 border-t bg-background px-3 py-2 text-xs", visibleError && "bg-message-error/50 text-message-error-foreground")}
        initial={reduced ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16, ease: EASE_OUT }}>
        {visibleError ? <>
          <AlertCircleIcon className="size-4 shrink-0" /><span className="line-clamp-3 min-w-0 flex-1 wrap-anywhere">
            {project && "v" + project.head.revision + " · "}{conflict ? label("stale") : error}
          </span>
          {project && (conflict || space !== "viewer") && <Button variant="outline" size="sm" onClick={() => {
            setPanel(conflict ? "history" : "details")
            setError("")
          }}>{label(conflict ? "compare" : "edit")}</Button>}
          <Action icon={RefreshCwIcon} label={label("refresh")} onClick={() => { setError(""); void studio.refresh().catch(studio.onError) }} />
          <Action icon={XIcon} label={label("close")} onClick={() => setError("")} />
        </> : <>
          <LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" />
          <span className="flex-1">{label(launching ? "connecting" : progress)}{project && " · v" + project.head.revision}</span>
          {job && job.phase !== "publishing" && <Button size="sm" variant="ghost" onClick={studio.cancel}>{label("cancel")}</Button>}
        </>}
      </motion.div>}
    </AnimatePresence>
    {dialog && <ProjectDialog name={dialog} home={home} studio={studio} source={source} file={file} close={close}
      complete={(next, result, addedObject) => {
        close()
        const edited = result.draft?.sources.find(s => s.id === result.draft?.sourceId)
        const selection = edited && addedObject ? { sourceId: edited.id, objectId: edited.objects?.at(-1)?.id }
          : firstSelection(edited ? [edited] : result.head.sources, next)
        setFocus({ projectId: result.projectId, space: next, selection })
      }} />}
    {session.provider === "standalone" && "sessionId" in home && <button type="button"
      className="absolute bottom-8 left-2 inline-flex items-center gap-1 rounded-md bg-card px-2 py-1 text-xs shadow-sm" onClick={() => studio.changeDirectory(home)}>
      {label("home")}<ArrowUpRightIcon className="size-3" />
    </button>}
  </div>
}
