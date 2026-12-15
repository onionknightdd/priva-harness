import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react"
import { useTheme } from "next-themes"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { ArrowUpRightIcon, Axis3DIcon, BoxIcon, CameraIcon, CheckIcon, CircleIcon, FocusIcon, Grid2X2Icon, HandIcon, LayersIcon,
  LoaderCircleIcon, MaximizeIcon, MessageSquarePlusIcon, MousePointer2Icon, Move3DIcon, PaintBucketIcon, PauseIcon, PlayIcon, Rotate3DIcon,
  RulerDimensionLineIcon, RulerIcon, ScalingIcon, ScissorsIcon, SlidersHorizontalIcon, XIcon, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { EASE_OUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import type { ModelAnchor } from "@/features/agent-message/file-annotation"
import { downloadBlob } from "@/features/files/preview/download-text-file"
import { PrintOptions } from "@/features/files/preview/model/model-view-menus"
import { ModelSlider } from "@/features/files/preview/model/model-controls"
import { ModelZoom } from "@/features/files/preview/model/model-zoom"
import { standardViews, type StandardView } from "@/features/files/preview/model/model-camera"
import { measurementValue } from "@/features/files/preview/model/model-measurement"
import { Annotations, Axes } from "./annotations"
import { engineName, nodeKey, shortNumber, type Selection, type Source, type Space, type Tool } from "./api"
import { Action, Menu } from "@/components/workspace-controls"
import { useLabels } from "./labels"
import type { ProjectController } from "./use-project"
import { Viewport, type CameraState, type LocalEdit, type Section } from "./viewport"

const icons: Record<Tool, LucideIcon> = {
  select: MousePointer2Icon, pan: HandIcon, measure: RulerIcon, section: ScissorsIcon, screenshot: CameraIcon,
  reference: MessageSquarePlusIcon, focus: FocusIcon, move: Move3DIcon, rotate: Rotate3DIcon, scale: ScalingIcon,
  material: PaintBucketIcon, dimensions: RulerDimensionLineIcon, hole: CircleIcon,
}
const controls: Record<Space, Tool[]> = {
  viewer: ["select", "pan", "measure", "section", "screenshot", "reference", "focus"],
  studio: ["select", "move", "rotate", "scale", "material", "screenshot", "focus"],
  cad: ["select", "dimensions", "hole", "measure", "section", "reference", "focus"],
}
const empty: ModelAnchor[] = []
export type StageProps = {
  studio: ProjectController; space: Space; picks: Selection[]; source?: Source; sources: Source[]
  tool: Tool; onTool: (value: Tool) => void; hidden: string[]; onHidden: (ids: string[]) => void
  narrow: boolean; compact: boolean; mobile: boolean; active: boolean; isCad: boolean
  onPick: (value: Selection, additive?: boolean) => void; onNative: (source: Source) => void; onReference: () => void
  local?: LocalEdit; onLocal: (edit?: LocalEdit) => void; viewport: MutableRefObject<Viewport | undefined>
}
const maxPreviewBytes = 6 * 1024 * 1024 / 4 * 3

// Preserve the original PNG whenever it fits the event channel. Only the AI
// attachment can be resized, always from the original, never the WebGL canvas.
async function encode(blob: Blob) {
  if (blob.size > maxPreviewBytes) {
    const bitmap = await createImageBitmap(blob)
    try {
      const canvas = document.createElement("canvas")
      const ctx = canvas.getContext("2d")
      if (!ctx) throw new Error("Could not resize the PNG preview")
      let scale = 1
      for (let attempt = 0; blob.size > maxPreviewBytes; attempt++) {
        if (attempt === 4) throw new Error("The PNG preview exceeds the viewport size limit")
        scale *= 0.95 * Math.sqrt(maxPreviewBytes / blob.size)
        canvas.width = Math.max(1, Math.floor(bitmap.width * scale))
        canvas.height = Math.max(1, Math.floor(bitmap.height * scale))
        ctx.imageSmoothingQuality = "high"
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
          result => result ? resolve(result) : reject(new Error("Could not encode the PNG preview")), "image/png"))
      }
    } finally { bitmap.close() }
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",")[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export function Stage(props: StageProps) {
  const { studio, viewport, space, tool, onTool, picks, source, sources, mobile, compact, hidden, onHidden, isCad, active,
    onPick, onNative, onReference, local, onLocal } = props
  const { project, compare, before, session, preview, onError } = studio
  const { label } = useLabels()
  const { resolvedTheme } = useTheme()
  const reduced = useReducedMotion()
  const host = useRef<HTMLDivElement>(null)
  const saved = useRef<Record<string, CameraState>>({})
  const [view, setView] = useState<Viewport>()
  const [clipping, setClipping] = useState<Section>()
  const [markers, setMarkers] = useState<ModelAnchor[]>(empty)
  const [playing, setPlaying] = useState(false)
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState("")
  const [loading, setLoading] = useState(false)
  const [, repaint] = useState(0)
  const paint = useCallback(() => repaint(n => n + 1), [])
  const down = useRef<{ x: number; y: number; id: number } | null>(null)
  const projectId = project!.projectId
  const version = compare && before ? compare : project!.head
  const draft = compare ? undefined : project!.draft
  const cameraKey = projectId + (isCad ? "-cad-" + sources[0]?.id : "-scene")
  const partKey = useMemo(() => JSON.stringify(sources.map(s => [
    s.id, s.preview.name, s.preview.digest, s.unit, s.offset, s.design, s.objects?.map(o => o.id),
  ])), [sources])
  const workspaceKey = JSON.stringify(session)
  const installed = useRef<{ key: string; camera: string } | undefined>(undefined)
  const instance = useRef<Viewport | undefined>(undefined)
  const current = useRef({ sources, draft, version, space, isCad, session })
  current.current = { sources, draft, version, space, isCad, session }
  const selected = picks[0]
  const scene = view?.scene
  const quad = !!scene?.presentation.quad
  const projection = scene?.presentation.projection
  const mesh = !!view?.assembly?.model.metadata.triangleCount
  const canAnimate = !!view?.assembly?.model.animations.length
  const canOpen = source && source.engine !== "viewer" && studio.catalog.engines.includes(source.engine) && !compare
  const mode = scene?.presentation.mode
  const plate = scene?.presentation.plate

  useLayoutEffect(() => {
    const target = host.current
    if (!target) return
    saved.current = {}
    const observer = new ResizeObserver(() => { instance.current?.resize(); paint() })
    observer.observe(target)
    return () => {
      observer.disconnect()
      instance.current?.dispose()
      instance.current = undefined
      installed.current = undefined
      viewport.current = undefined
    }
  }, [workspaceKey, projectId, viewport, paint])

  useLayoutEffect(() => {
    const target = host.current
    if (!target) return
    const key = cameraKey + partKey + ":" + retry
    if (!active) { instance.current?.scene.setVisible(false); return }
    if (installed.current?.key === key && instance.current) {
      viewport.current = instance.current
      setView(instance.current)
      setFailed("")
      setLoading(false)
      instance.current.scene.setVisible(true)
      return
    }
    const abort = new AbortController()
    const { sources, draft, version, space, session } = current.current
    if (instance.current && installed.current) saved.current[installed.current.camera] = instance.current.cameraState()
    // Assembly can fail after detaching the previous model. Only reuse an
    // installation after load, camera restore and assembly all succeeded.
    installed.current = undefined
    viewport.current = undefined
    setView(undefined)
    setFailed("")
    setLoading(true)
    setMarkers(empty)
    setPlaying(false)
    const load = async () => {
      const next = instance.current ??= new Viewport(target, paint)
      next.scene.setVisible(false)
      await next.load({ sources, session, projectId, draftId: draft?.id, versionId: version.id },
        abort.signal, saved.current[cameraKey], space, (draft ?? version).sources)
      if (abort.signal.aborted) return
      installed.current = { key, camera: cameraKey }
      viewport.current = next
      setView(next)
      setLoading(false)
    }
    void load().catch(error => {
      if (abort.signal.aborted) return
      setLoading(false)
      setFailed(error instanceof Error ? error.message : String(error))
    })
    return () => abort.abort()
  }, [workspaceKey, partKey, projectId, cameraKey, paint, retry, viewport, active])

  const pose = useCallback((value: NonNullable<LocalEdit["pose"]>) => {
    if (selected?.objectId) onLocal({ ...local, sourceId: selected.sourceId, ids: [selected.objectId], pose: value })
  }, [local, selected, onLocal])
  useEffect(() => {
    if (!view) return
    view.sync({ tool, selection: picks, active, hidden, section: clipping, markers, playing, local, onPose: pose })
  }, [tool, view, picks, active, hidden, clipping, markers, playing, local, pose, quad, projection, mode, plate])
  useEffect(() => { if (tool !== "measure") setMarkers(empty) }, [tool])
  useEffect(() => { if (tool === "section") setClipping(old => old ?? { axis: "x", fraction: 0.5 }) }, [tool])
  useEffect(() => { scene?.setTheme() }, [scene, resolvedTheme])
  useEffect(() => {
    if (!view || !active || draft || compare || local) return
    preview.current = async request => {
      if (request.versionId !== version.id) throw new Error("The active version has changed")
      if (request.event === "capture_view") return { image: await encode(await view.scene.screenshot()) }
      if (request.view && standardViews.includes(request.view as StandardView)) view.orient(request.view as StandardView)
      return {}
    }
    return () => { preview.current = undefined }
  }, [preview, view, active, draft, compare, local, version.id])

  const tools = useMemo(() => controls[space], [space])
  function activate(next: Tool) {
    if (!view || !scene) return
    if (next === "screenshot") {
      void scene.screenshot().then(blob => downloadBlob(project!.title + "-v" + version.revision + ".png", blob)).catch(onError)
    } else if (next === "reference") onReference()
    else if (next === "focus") view.focus(selected)
    else if (next === "section" && clipping) { setClipping(undefined); onTool("select") }
    else onTool(next)
  }
  function isolate() {
    const ids = new Set<string>()
    for (const part of sources) {
      if (!picks.some(p => p.sourceId === part.id)) ids.add(part.id)
      else if (!picks.some(p => p.sourceId === part.id && !p.objectId)) {
        for (const o of part.objects ?? []) if (!picks.some(p => p.sourceId === part.id && p.objectId === o.id)) ids.add(nodeKey(part.id, o.id))
      }
    }
    onHidden([...ids])
  }
  const distance = measurementValue(markers, "distance")
  const unitless = sources.some(s => s.unit === "unknown")
  const selectedTool = (item: Tool) => item === "section" ? !!clipping : item === tool
  function showPlate(index?: number) {
    setMarkers(empty)
    setClipping(undefined)
    if (tool === "section") onTool("select")
    if (selected?.anchor) onPick({ sourceId: selected.sourceId })
    onHidden([])
    scene?.setPlate(index)
  }
  const displayMenu = <Menu label={label("display")} icon={LayersIcon} compact={mobile} disabled={!view}>
    {mesh && (["material", "engineering", "wireframe"] as const).map(item =>
      <DropdownMenuItem key={item} onClick={() => scene?.setDisplay(item)}>{label(item)}{mode === item && <CheckIcon className="ml-auto" />}</DropdownMenuItem>)}
    {mesh && <DropdownMenuSeparator />}
    {mesh && <DropdownMenuItem onClick={() => scene?.setQuad(!quad)}><Grid2X2Icon />{label("quad")}{quad && <CheckIcon className="ml-auto" />}</DropdownMenuItem>}
    <DropdownMenuItem disabled={!selected} onClick={isolate}>{label("isolate")}</DropdownMenuItem>
    <DropdownMenuItem onClick={() => plate === undefined ? onHidden([]) : showPlate()}>{label("showAll")}</DropdownMenuItem>
    <PrintOptions print={view?.assembly?.model.metadata.print} plate={plate} onPlate={showPlate} />
    {space !== "viewer" && <DropdownMenuItem onClick={() => activate("screenshot")}><CameraIcon />{label("screenshot")}</DropdownMenuItem>}
    {space === "studio" && <DropdownMenuItem onClick={onReference}><MessageSquarePlusIcon />{label("reference")}</DropdownMenuItem>}
  </Menu>
  return <div className="@container/stage relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-muted/70" data-stage={loading ? "loading" : failed ? "failed" : "ready"}>
    <div ref={host} className={cn("absolute inset-0 bg-[color-mix(in_oklch,var(--muted),var(--background)_30%)] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      (loading || failed) && "[&>canvas]:invisible",
      tool === "measure" ? "cursor-crosshair" : tool === "pan" && "cursor-grab active:cursor-grabbing")}
      role="application" aria-label={label("stage")} tabIndex={0}
      onKeyDown={event => {
        if (event.key === "Escape") { scene?.setQuad(false); setClipping(undefined); onTool("select") }
        if (event.key === "Home") { event.preventDefault(); view?.fit(); paint() }
        if (!quad && (event.key === "+" || event.key === "=")) { event.preventDefault(); scene?.controls.zoomBy(1.25) }
        if (!quad && event.key === "-") { event.preventDefault(); scene?.controls.zoomBy(0.8) }
        if (event.key.toLowerCase() === "f" && !event.metaKey && !event.ctrlKey) view?.focus(selected)
      }}
      onPointerDown={event => {
        down.current = event.button === 0 && event.isPrimary ? { x: event.clientX, y: event.clientY, id: event.pointerId } : null
      }}
      onPointerCancel={() => { down.current = null }}
      onPointerUp={event => {
        const start = down.current
        down.current = null
        if (!view?.assembly || view.dragging || !start || start.id !== event.pointerId || tool === "pan" ||
          Math.hypot(start.x - event.clientX, start.y - event.clientY) > 5) return
        const hit = view.scene.pick(event.clientX, event.clientY)
        if (!hit) return
        if (tool === "measure") setMarkers(old => old.length === 1 ? [...old, hit] : [hit])
        else {
          const item = view.assembly.locate(hit)
          if (item) onPick(item, event.metaKey || event.ctrlKey || event.shiftKey)
        }
      }} />
    <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(var(--muted-foreground)_0.6px,transparent_0.9px)] bg-size-[22px_22px] opacity-[0.085]" />
    {view && source && selected && tool !== "measure" && !clipping && <Annotations source={source} pick={selected} view={view} dimensions={isCad} onPick={onPick} />}
    {view && !mobile && !quad && !isCad && <Axes view={view} />}
    <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 p-3 *:pointer-events-auto">
      <Menu label={label(!compact && projection ? projection : "view")} compact={mobile} icon={BoxIcon} disabled={!view}>
        <DropdownMenuItem onClick={() => { view?.fit(); paint() }}><MaximizeIcon />{label("fit")}</DropdownMenuItem>
        {standardViews.map(v => <DropdownMenuItem key={v} onClick={() => view?.orient(v)}>{label(v)}</DropdownMenuItem>)}
        {mesh && <DropdownMenuSeparator />}
        {mesh && (["perspective", "orthographic"] as const).map(p => <DropdownMenuItem key={p} onClick={() => scene?.setProjection(p)}>
          {label(p)}{projection === p && <CheckIcon className="ml-auto" />}</DropdownMenuItem>)}
      </Menu>
      {displayMenu}
      {compact && <Menu label={label("tools")} icon={SlidersHorizontalIcon} disabled={!view}>
        {tools.map(item => {
          const Icon = icons[item]
          return <DropdownMenuItem key={item} disabled={quad && item !== "screenshot"} onClick={() => activate(item)}>
            <Icon />{label(item)}{selectedTool(item) && <CheckIcon className="ml-auto" />}</DropdownMenuItem>
        })}
      </Menu>}
      {canAnimate && <Action label={label(playing ? "pause" : "play")} icon={playing ? PauseIcon : PlayIcon} onClick={() => setPlaying(!playing)} />}
      <div className="flex-1" />
      {canOpen && <Button size="sm" data-action="native" variant="outline" aria-label={label("native", { app: engineName(source.engine) })}
        disabled={studio.pending} className="gap-2 rounded-lg bg-background text-xs shadow-xs pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => onNative(source)}>
        <ArrowUpRightIcon />{mobile ? engineName(source.engine) : label("native", { app: engineName(source.engine) })}
      </Button>}
    </div>
    {!!view && !compact && <div role="toolbar" aria-label={label("tools")} className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-2xl border bg-background/95 p-1.5 shadow-sm backdrop-blur-sm">
      {tools.map(item => <Action key={item} icon={icons[item]} label={label(item)} id={item}
        className="size-9 [&_svg]:size-[17px]" disabled={quad && item !== "screenshot"} selected={selectedTool(item)} onClick={() => activate(item)} />)}
    </div>}
    {view && !compact && <div className="pointer-events-none absolute bottom-3 left-4 text-[11px] text-muted-foreground">
      {label(quad ? "quad" : projection ?? "perspective")}<span className="mx-2 opacity-50">/</span>{isCad ? "mm" : label(mode ?? "material")}
    </div>}
    {view && isCad && !compact && <span className="absolute right-4 bottom-3 text-[11px] text-muted-foreground">{label("exact")} · FreeCAD</span>}
    {scene && !loading && !failed && !quad && <ModelZoom controls={scene.controls} className={cn("absolute right-3",
      compact ? "bottom-3" : "bottom-21 @min-[760px]/stage:bottom-8",
      tool === "measure" && (compact ? "bottom-18" : "bottom-36 @min-[760px]/stage:bottom-8"),
      tool === "section" && clipping && (compact ? "bottom-30" : "bottom-48 @min-[760px]/stage:bottom-8"))} />}
    <AnimatePresence>
      {view && (tool === "measure" || tool === "section" && clipping) && <motion.div
        initial={reduced ? false : { y: 4, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15, ease: EASE_OUT }}
        className={cn("absolute left-1/2 min-w-48 -translate-x-1/2 rounded-xl border bg-background/95 px-3 py-2 shadow-sm", compact ? "bottom-3" : "bottom-21")}>
        <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
          {tool === "measure" ? distance === null ? label(markers.length ? "pickNext" : "pickFirst") :
            label("approx") + " " + shortNumber(distance * (unitless ? 1 : 1000)) + " " + (unitless ? label("unknown") : "mm")
            : clipping && <><Axis3DIcon className="size-4" />{(["x", "y", "z"] as const).map(axis => <Button key={axis} size="xs"
              variant={axis === clipping.axis ? "default" : "ghost"} onClick={() => setClipping({ ...clipping, axis })}>{axis.toUpperCase()}</Button>)}</>}
          <Action label={label("close")} icon={XIcon} onClick={() => { if (tool === "section") setClipping(undefined); onTool("select") }} />
        </div>
        {tool === "section" && clipping && <ModelSlider label={label("position")} min={0} max={100} step={1} value={Math.round(clipping.fraction * 100)}
          onChange={n => setClipping({ ...clipping, fraction: n / 100 })} />}
      </motion.div>}
    </AnimatePresence>
    {loading && <div className="pointer-events-none absolute inset-0 grid place-items-center text-muted-foreground" role="status"><LoaderCircleIcon className="size-6 animate-spin motion-reduce:animate-none" aria-label={label("loading")} /></div>}
    {failed && <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center text-sm">
      {failed}<Button size="sm" variant="outline" onClick={() => setRetry(n => n + 1)}>{label("retry")}</Button>
    </div>}
  </div>
}
