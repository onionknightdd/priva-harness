import { useRecordDraft } from "@/features/drafts/use-record-draft"
import { useState, type ReactNode } from "react"
import { CheckIcon, DownloadIcon, FileBoxIcon, ImportIcon, LoaderCircleIcon, PlusIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ModelSelect } from "@/features/files/preview/model/model-controls"
import { DirectoryPickerDialog } from "@/features/project-directory/directory-picker-dialog"
import { assetUrl, spaceName, engineName, expected, type ImportFile, type Project, type Source, type Space, type Workspace } from "./api"
import type { DialogName } from "./controls"
import { useLabels } from "./labels"
import type { ProjectController } from "./use-project"

const acceptedModels = ".blend,.fcstd,.glb,.gltf,.stl,.obj,.3mf,.step,.stp,.igs,.iges,.ply,.pcd"
export function NumberField({ label, value, suffix = "mm", onChange, min, max, original, disabled }: {
  label: string; value: number; suffix?: string; onChange: (value: number) => void; min?: number; max?: number; original?: string; disabled?: boolean
}) {
  const [raw, setRaw] = useState<string>()
  const shown = raw ?? (Number.isFinite(value) ? String(Number(value.toFixed(4))) : "")
  return <label className="grid min-w-0 gap-2 text-xs text-muted-foreground">
    <span className="flex items-center justify-between gap-1"><span>{label}</span>{original && <span className="text-[11px] tabular-nums">{original}</span>}</span>
    <span className="relative">
      <Input type="number" step="any" min={min} max={max} aria-label={label} disabled={disabled} value={shown} inputMode="decimal"
        className="h-10 rounded-lg pr-9 text-sm text-foreground tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        aria-invalid={!Number.isFinite(value) || min !== undefined && value < min || max !== undefined && value > max}
        onChange={event => { setRaw(event.target.value); onChange(event.target.valueAsNumber) }} onBlur={() => setRaw(undefined)} />
      {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center">{suffix}</span>}
    </span>
  </label>
}

function NameField({ value, set, name }: { value: string; set: (name: string) => void; name: string }) {
  return <label className="grid gap-2 text-xs text-muted-foreground">{name}
    <Input value={value} className="text-sm text-foreground" maxLength={100} onChange={event => set(event.target.value)} />
  </label>
}

function Submit({ title, disabled, icon, onClick }: { title: string; disabled: boolean; icon: ReactNode; onClick: () => void }) {
  return <DialogFooter><Button disabled={disabled} data-action="confirm" onClick={onClick}>{icon}{title}</Button></DialogFooter>
}

function ImportDialog({ file, studio, onComplete }: { file?: ImportFile; studio: ProjectController; onComplete: (space: Space, project: Project, addedObject?: boolean) => void }) {
  const { label } = useLabels()
  const [input, setInput] = useState(file)
  const [title, setTitle] = useState(file?.name.replace(/\.[^.]+$/, "").slice(0, 100) ?? "")
  const [into, setInto] = useState("new")
  const [unit, setUnit] = useState("unknown")
  const [requested, setRequested] = useState<Space>()
  const ext = input?.name.split(".").at(-1)?.toLowerCase()
  const targets: Space[] = []
  if (ext !== "blend" && ext !== "fcstd") targets.push("viewer")
  const engines = studio.catalog.engines
  if (ext && engines.includes("blender") && ["blend", "glb", "gltf", "stl", "obj", "ply"].includes(ext)) targets.push("studio")
  if (ext && engines.includes("freecad") && ["fcstd", "step", "stp", "iges", "igs"].includes(ext)) targets.push("cad")
  const unitless = !!ext && ["obj", "stl", "ply", "pcd"].includes(ext)
  const target = requested && targets.includes(requested) ? requested : targets.at(-1)
  const project = studio.project
  const submit = () => {
    if (!input || !target) return
    const args = { title, target, ...(input.path && { sourcePath: input.path }),
      ...(unitless && unit !== "unknown" && { unit }), ...(project && into === "current" && expected(project)) }
    void studio.mutate("import_asset", args, input.file).then(result => { if (result) onComplete(target, result) })
  }
  return <>
    <DialogHeader><DialogTitle>{label("import")}</DialogTitle><DialogDescription>{label("copy")}</DialogDescription></DialogHeader>
    <label className="relative flex min-h-25 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/40 p-4 text-sm focus-within:ring-2 focus-within:ring-ring">
      <ImportIcon className="size-5 text-muted-foreground" /><span className="max-w-full truncate">{input?.name ?? label("localFile")}</span>
      <input type="file" accept={acceptedModels} aria-label={label("localFile")} className="sr-only" onChange={event => {
        const file = event.target.files?.[0]
        if (!file) return
        setInput({ name: file.name, file }); setTitle(file.name.replace(/\.[^.]+$/, "").slice(0, 100)); setRequested(undefined); setUnit("unknown")
      }} />
    </label>
    {!input ? <p className="text-xs leading-relaxed text-muted-foreground">{label("supported")}</p> : <>
      <NameField value={title} set={setTitle} name={label(into === "current" ? "partName" : "name")} />
      {!targets.length ? <p role="alert" className="text-sm text-destructive">{label("noWorker")}</p> :
        <ModelSelect label={label("target")} value={target!} onChange={v => setRequested(v as Space)}
          options={targets.map(value => ({ value, label: spaceName[value] }))} />}
      {unitless && <ModelSelect label={label("inputUnit")} value={unit} onChange={setUnit}
        options={["unknown", "mm", "cm", "m", "in"].map(value => ({ value, label: value === "unknown" ? label("unknown") : value }))} />}
      {project && !project.draft && <ModelSelect label={label("importTo")} value={into} onChange={setInto}
        options={[{ value: "new", label: label("newCopy") }, { value: "current", label: label("addCopy") }]} />}
    </>}
    <Submit disabled={!input || !target || !title.trim() || studio.pending || unitless && unit === "unknown" && (target !== "viewer" || into === "current")}
      title={label("import")} icon={<ImportIcon />} onClick={submit} />
  </>
}

function CreateDialog({ kind, studio, source, onComplete }: { kind: "studio" | "cad" | "sample" | "primitive" | "newPart" | "newScene"
  studio: ProjectController; source?: Source; onComplete: (space: Space, project: Project, addedObject?: boolean) => void }) {
  const { label } = useLabels()
  const scene = kind === "studio" || kind === "newScene" || kind === "primitive"
  const sample = kind === "sample"
  const adding = kind === "newScene" || kind === "newPart" || kind === "primitive"
  const heading = label(kind === "primitive" ? "primitive" : sample ? "sample" : scene ? "newScene" : "newPart")
  const [title, setTitle] = useState(sample ? "Pocket 01" : kind === "primitive" ? label("newObject") : heading)
  const [shape, setShape] = useState("box")
  const [size, setSize] = useState([24, 24, 24])
  const { project, pending, mutate } = studio
  const values = { title, shape, size }
  const recovery = useRecordDraft<typeof values>("form", JSON.stringify(["create", studio.session.cwd, kind, project?.projectId, source?.id]),
    value => { setTitle(value.title); setShape(value.shape); setSize(value.size) })
  const change = (patch: Partial<typeof values>) => {
    const next = { ...values, ...patch }
    setTitle(next.title)
    setSize(next.size)
    setShape(next.shape)
    recovery.save(next)
  }
  const submit = () => {
    const space = sample ? "viewer" : scene ? "studio" : "cad"
    const args = { title, template: sample ? "camera" : space }
    const done = (result?: Project) => { if (result) { recovery.clear(); onComplete(space, result, kind === "primitive") } }
    if (!adding || !project) { void mutate("create_project", args).then(done); return }
    const edit = { title, summary: heading + " · " + title, ...expected(project), draftId: project.draft?.id }
    if (scene) {
      void mutate("edit_scene", { ...edit, sourceId: kind === "primitive" ? source?.id : undefined,
        edits: [{ op: "add", name: title, shape, dimensions: size, position: kind === "primitive" ? [0, 0, size[2] / 2 + 40] : [0, 0, 0],
          material: { color: "#D6D1C5", roughness: 0.42, metallic: 0.1 } }] }).then(done)
    } else {
      void mutate("edit_features", { ...edit, design: { length: 80, width: 30, height: 5, holes: [15, 65].map((x, i) => ({
        name: label(i ? "rightHole" : "leftHole"), x, y: 15, diameter: 4.2, group: "pair",
      })) } }).then(done)
    }
  }
  return <>
    <DialogHeader><DialogTitle>{heading}</DialogTitle>
      <DialogDescription>{sample ? "Pocket 01 · Blender + FreeCAD" : scene ? "Blender · .blend / GLB" : "FreeCAD · 80 × 30 × 5 mm · 2 × Ø 4.2 mm"}</DialogDescription>
    </DialogHeader>
    <NameField value={title} set={title => change({ title })} name={label(adding ? "partName" : "name")} />
    {adding && scene && <>
      <ModelSelect label={label("primitive")} value={shape} onChange={shape => change({ shape })}
        options={preferShapes.map(value => ({ value, label: label(value) }))} />
      <div className="grid grid-cols-3 gap-2">{size.map((v, i) =>
        <NumberField key={i} label={"XYZ"[i]} value={v} min={0.001} onChange={v => change({ size: size.map((n, j) => i === j ? v : n) })} />)}</div>
    </>}
    <Submit title={heading} disabled={pending || !title.trim() || !size.every(n => n > 0)} icon={<PlusIcon />} onClick={submit} />
  </>
}
const preferShapes = ["box", "cylinder", "sphere", "torus", "cone"] as const

function ExportDialog({ studio, project, source }: { studio: ProjectController; project: Project; source?: Source }) {
  const { label, title } = useLabels()
  const { head, outputs, draft, projectId, history } = project
  const [sourceId, setSource] = useState(source?.id ?? head.sources[0]?.id)
  const part = head.sources.find(s => s.id === sourceId) ?? head.sources[0]
  const [choice, setFormat] = useState("")
  const [pixels, setPixels] = useState("960×720")
  const [samples, setSamples] = useState(8)
  const [saved, setSaved] = useState(false)
  const { pending, mutate, commit, catalog, session } = studio
  if (!part) return null
  const formats = [{ value: "source", label: label("source") + " · " + part.source.name.split(".").at(-1) }]
  if (part.engine !== "viewer") {
    const preview = part.engine === "freecad" ? "step" : "glb"
    formats.unshift({ value: preview, label: preview.toUpperCase() })
    if (catalog.engines.includes(part.engine)) {
      for (const value of ["bundle", "3mf", "stl"]) formats.push({ value, label: value === "bundle" ? label("bundle") + " · ZIP" : value.toUpperCase() })
      if (part.engine === "blender") formats.push({ value: "render", label: label("render") + " · PNG" })
    }
  }
  const format = formats.some(o => o.value === choice) ? choice : formats[0].value
  const run = () => {
    const args = { projectId, sourceId: part.id, versionId: head.id }
    const [width, height] = pixels.split("×").map(Number)
    if (format === "render") void mutate("render_scene", { ...args, width, height, samples })
    else void mutate("export_asset", { ...args, format })
  }
  return <>
    <DialogHeader><DialogTitle>{label("export")}</DialogTitle>
      <DialogDescription className="truncate">{project.title} · v{head.revision} · {engineName(part.engine)} · {format === "glb" ? "m" : part.unit === "unknown" ? label("unknown") : part.unit === "file" ? label("fromFile") : part.unit}</DialogDescription>
    </DialogHeader>
    {draft && !saved ? <>
      <p className="text-sm text-muted-foreground">{label("draftHint")}</p>
      <Button disabled={pending} onClick={() => void commit()}>{label("apply")}</Button>
      <Button variant="outline" disabled={pending} onClick={() => setSaved(true)}>{label("savedOnly")} v{head.revision}</Button>
    </> : <>
      <div className="grid grid-cols-2 gap-3">
        <ModelSelect label={label("part")} value={part.id} onChange={setSource} options={head.sources.map(v => ({ value: v.id, label: title(v.title) }))} />
        <ModelSelect label={label("format")} value={format} onChange={setFormat} options={formats} />
      </div>
      {format === "render" && <>
        <div className="grid grid-cols-2 gap-3"><ModelSelect label={label("size")} value={pixels} onChange={setPixels}
          options={["640×480", "960×720", "1600×1200", "1920×1080"].map(value => ({ value, label: value }))} />
          <NumberField label={label("samples")} value={samples} suffix="" min={1} max={32} onChange={setSamples} /></div>
        <p className="text-xs text-muted-foreground">{label("cycles")}</p>
      </>}
      {["bundle", "3mf", "stl"].includes(format) && <p className="text-xs leading-5 text-muted-foreground">{label(format === "bundle" ? "bundleInfo" : "meshInfo")}</p>}
      <Button onClick={run} disabled={pending || format === "render" && !(Number.isInteger(samples) && samples > 0 && samples <= 32)} data-action="generate">
        {pending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <FileBoxIcon />}{label(format === "render" ? "render" : "export")} v{head.revision}
      </Button>
    </>}
    {outputs.length > 0 && <section className="grid min-w-0 gap-2 border-t pt-3">
      <h3 className="text-sm font-medium">{label("output")}</h3>
      {[...outputs].reverse().slice(0, 10).map(item => {
        const url = assetUrl(session, projectId, item.versionId, item.id, "output")
        const v = history.find(v => v.id === item.versionId)?.revision
        return <div key={item.id} className="grid gap-2">
          {item.asset.name.endsWith(".png") && <img alt={label("render")} src={url} className="max-h-44 w-full rounded-lg bg-muted object-contain" />}
          <div className="flex items-center gap-2 text-xs">
            <span className="flex-1 truncate">v{v} · {title(head.sources.find(s => s.id === item.sourceId)?.title ?? "")} · {item.asset.name}</span>
            <a className="inline-flex items-center gap-1.5 rounded-lg p-2 font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" href={url + "&download=1"}
              download={project.title + "-v" + v + "-" + item.asset.name}><DownloadIcon className="size-3.5" />{label("download")}</a>
          </div>
          {item.checks && <p className="text-xs text-muted-foreground">{(["openEdges", "windingErrors", "degenerate"] as const).map(key =>
            (key === "windingErrors" ? label("winding") : label(key)) + " " + item.checks![key]).join(" · ")}</p>}
        </div>
      })}
    </section>}
  </>
}

export function ProjectDialog({ name, home, file, studio, source, close, complete }: { name: DialogName; file?: ImportFile; home: Workspace
  studio: ProjectController; source?: Source; close: () => void; complete: (space: Space, project: Project, addedObject?: boolean) => void }) {
  const { label } = useLabels()
  const { project, pending, error, session, job } = studio
  if (name === "directory") return <DirectoryPickerDialog open initialPath={session.cwd || home.cwd} onOpenChange={value => { if (!value) close() }}
    onConfirm={cwd => { studio.changeDirectory({ provider: "standalone", cwd }); close() }} />
  return <Dialog open onOpenChange={value => { if (!value && !pending) close() }}>
    <DialogContent showCloseButton={!pending} className="max-h-[85dvh] overflow-y-auto rounded-2xl sm:max-w-md">
      {name === "export" ? project && <ExportDialog project={project} studio={studio} source={source} />
        : name === "import" ? <ImportDialog file={file} studio={studio} onComplete={complete} />
        : name === "discard" ? <>
          <DialogHeader><DialogTitle>{label("discardConfirm")}</DialogTitle><DialogDescription>{label("discardHint")}</DialogDescription></DialogHeader>
          <Submit title={label("discard")} icon={<CheckIcon />} disabled={pending} onClick={() => void studio.commit(true).then(result => { if (result) close() })} />
        </> : <CreateDialog kind={name} studio={studio} source={source} onComplete={complete} />}
      {pending && <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" />
        {label("working")}{job && job.phase !== "publishing" && <Button className="ml-auto" size="sm" variant="ghost" onClick={studio.cancel}>{label("cancel")}</Button>}</div>}
      {error && <p role="alert" className="text-sm text-destructive wrap-anywhere">{error}</p>}
    </DialogContent>
  </Dialog>
}
