import { useRecordDraft } from "@/features/drafts/use-record-draft"
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import { BoxIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ChevronsDownIcon, ChevronsUpIcon, CircleIcon, EyeIcon, EyeOffIcon, FileBoxIcon,
  Link2Icon, MessageSquarePlusIcon, PlusIcon, SearchIcon, Trash2Icon, Undo2Icon, XIcon } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { Button } from "@/components/ui/button"
import { PopupsArmedContext } from "@/components/ui/popups-armed-context"
import { Input } from "@/components/ui/input"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { ModelSlider } from "@/features/files/preview/model/model-controls"
import { EASE_OUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import { call, engineName, expected, nodeKey, sameSelection, shortNumber, type Hole, type Plate, type SceneObject, type Selection, type Source, type Space, type Tool } from "./api"
import { Action, Menu } from "@/components/workspace-controls"
import { History, type DialogName } from "./controls"
import { NumberField } from "./dialogs"
import { useLabels } from "./labels"
import type { ProjectController } from "./use-project"
import type { LocalEdit } from "./viewport"

type Props = {
  studio: ProjectController; source?: Source; sources: Source[]; picks: Selection[]; space: Space; tool: Tool
  mobile: boolean; narrow: boolean; history: boolean; expanded: boolean; toggle: () => void
  hidden: string[]; onHide: (ids: string[]) => void; onPick: (pick: Selection, additive?: boolean) => void
  onSpace: (space: Space) => void; onTool: (tool: Tool) => void; onReference: () => void; onClose: () => void
  onDialog: (name: DialogName) => void; local?: LocalEdit; onLocal: (edit?: LocalEdit) => void
}

type TreeProps = Pick<Props, "sources" | "picks" | "space" | "hidden" | "onPick" | "onHide" | "onDialog"> & {
  disabled: boolean; blender: boolean; freecad: boolean
}
// Retain keyboard traversal and find-in-page for long lists. Let the browser
// skip offscreen layout and mount a row's tooltip only on pointer/focus.
const TreeRow = memo(function TreeRow({ id, sourceId, objectId, featureId, text, depth, selected, focused, invisible,
  active, onPick, onHide, label, group, branch, open, toggle, toggleLabel, hide }: {
  id: string; sourceId: string; objectId?: string; featureId?: string; text: string; depth: number
  selected: boolean; focused: boolean; invisible: boolean; active: RefObject<HTMLButtonElement | null>
  onPick: TreeProps["onPick"]; onHide: TreeProps["onHide"]; label: string
  group: boolean; branch: boolean; open: boolean; toggle: (key: string) => void; toggleLabel: string; hide?: string[]
}) {
  const [armed, setArmed] = useState(false)
  const arm = () => setArmed(true)
  const Icon = featureId || objectId ? CircleIcon : BoxIcon
  return <div onPointerEnter={arm} onFocusCapture={arm}
    className={cn("group/row flex min-h-8 items-center gap-0.5 rounded-lg pr-1 text-[13px] hover:bg-muted/80 pointer-coarse:min-h-11",
      "[content-visibility:auto] [contain-intrinsic-block-size:auto_2rem] pointer-coarse:[contain-intrinsic-block-size:auto_2.75rem]",
      selected && "bg-usage-series-1/10 font-medium text-usage-series-1 hover:bg-usage-series-1/15 dark:text-usage-series-4")}
    style={{ paddingLeft: depth * 15 }}>
    {branch ? <Button size="icon-xs" variant="ghost" aria-expanded={open} aria-label={toggleLabel + " " + text}
      onClick={() => toggle(id)}>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</Button> : <span className="w-6 shrink-0" />}
    <Button ref={focused ? active : null} variant="ghost" size="sm" aria-pressed={selected} title={text}
      data-node={id} className={cn("min-w-0 flex-1 justify-start gap-2 px-1 text-[13px] font-normal hover:bg-transparent hover:text-inherit pointer-coarse:h-11", invisible && "opacity-50")}
      onClick={event => group ? toggle(id) : onPick({ sourceId, objectId, featureId }, event.metaKey || event.ctrlKey || event.shiftKey)}>
      <Icon aria-hidden className="size-3.5" strokeWidth={1.7} /><span className="truncate">{text}</span>
    </Button>
    {label && <PopupsArmedContext.Provider value={armed}>
      <Action label={label + " " + text} icon={invisible ? EyeOffIcon : EyeIcon}
        onClick={() => onHide(hide ?? [id])} className="size-7 text-muted-foreground/80 hover:text-foreground [&_svg]:size-3.5" />
    </PopupsArmedContext.Provider>}
  </div>
})

const Tree = memo(function Tree({ disabled, blender, freecad, sources, picks, space, hidden, onPick, onHide, onDialog }: TreeProps) {
  const { label, title } = useLabels()
  const [search, setSearch] = useState(false)
  const [query, setQuery] = useState("")
  const [collapsed, setCollapsed] = useState<string[]>([])
  const active = useRef<HTMLButtonElement>(null)
  const tree = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const selected = active.current
    const parent = tree.current
    if (selected && parent) {
      const { top, bottom } = selected.getBoundingClientRect()
      const bounds = parent.getBoundingClientRect()
      if (top < bounds.top || bottom > bounds.bottom) parent.scrollTop += top - bounds.top - bounds.height / 2
    }
  }, [picks, search])
  const toggle = useCallback((key: string) => setCollapsed(old => old.includes(key) ? old.filter(k => k !== key) : [...old, key]), [])
  const shown = label("show"), hideLabel = label("hide")
  const expand = label("expand"), collapse = label("collapse")
  const row = (pick: Selection, text: string, depth: number, children?: ReactNode[], hide?: string[], groupKey?: string) => {
    const id = groupKey ?? nodeKey(pick.sourceId, pick.objectId ?? pick.featureId)
    if (query && !text.toLowerCase().includes(query.toLowerCase()) && !children?.some(Boolean)) return null
    const focused = picks[0] && sameSelection(pick, picks[0]) && !groupKey
    const selected = !groupKey && picks.some(p => sameSelection(p, pick))
    const canHide = hide ?? (pick.featureId ? [] : [id])
    const invisible = canHide.length > 0 && canHide.every(key => hidden.includes(key))
    const open = !!query || !collapsed.includes(id)
    return <div key={id}>
      <TreeRow id={id} sourceId={pick.sourceId} objectId={pick.objectId} featureId={pick.featureId} text={text} depth={depth}
        selected={selected} focused={!!focused} invisible={invisible} active={active} onPick={onPick} onHide={onHide}
        group={!!groupKey} branch={!!children?.length} open={open} toggle={toggle} hide={hide}
        label={canHide.length ? invisible ? shown : hideLabel : ""} toggleLabel={open ? collapse : expand} />
      {open && children}
    </div>
  }
  const rows = sources.map(part => {
    const pick = { sourceId: part.id }
    let children: ReactNode[] = []
    if (part.design) {
      const holes = part.design.holes.map(hole => row({ ...pick, featureId: hole.id }, title(hole.name), 2))
      children = [holes.length ? row(pick, label("group"), 1, holes, [], part.id + "-holes") : null]
    } else if (part.objects) {
      const groupNames = ["Mount", "Lens ring", "Barrel", "Glass"]
      const small = (o: SceneObject) => /^(Rib|Optic) \d+$/.test(o.name)
      const group = (o: SceneObject) => groupNames.includes(o.name)
      const lens = part.objects.filter(group)
      const nested = part.objects.filter(small)
      const item = (o: SceneObject, depth: number) => row({ ...pick, objectId: o.id }, title(o.name), depth)
      const depth = sources.length > 1 ? 1 : 0
      const primary = part.objects.filter(o => !group(o) && !small(o))
      children = primary.map(o => item(o, depth))
      if (lens.length) children.splice(1, 0, row(pick, label("lens"), depth, lens.map(o => item(o, depth + 1)), lens.map(o => nodeKey(part.id, o.id)), part.id + "-lens"))
      if (nested.length) {
        const key = part.id + "-details"
        const expanded = !!query || collapsed.includes(key)
        const items = expanded ? nested.map(o => item(o, depth + 1)) : []
        if (!expanded || items.some(Boolean)) children.push(<div key={key}>
          <Button variant="ghost" size="sm" className="w-full justify-start text-xs text-muted-foreground" aria-expanded={expanded} onClick={() => toggle(key)}>
            {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}{label("objects")} · {nested.length}
          </Button>
          {expanded && items}
        </div>)
      }
      if (sources.length === 1) return children
    }
    return row(pick, title(part.title), 0, children)
  })
  const titleKey = space === "cad" ? "features" : space === "studio" ? "scene" : "parts"
  return <section className="flex min-h-0 shrink-0 basis-[42%] flex-col border-b">
    <div className="flex h-13 shrink-0 items-center gap-1 px-3">
      {search ? <Input autoFocus className="h-8 min-w-0 flex-1 text-xs" value={query} placeholder={label("search")} aria-label={label("search")} onChange={e => setQuery(e.target.value)} />
        : <h3 className="flex-1 pl-1 text-sm font-medium">{label(titleKey)}</h3>}
      <Action icon={search ? XIcon : SearchIcon} label={label(search ? "close" : "search")} onClick={() => { setQuery(""); setSearch(!search) }} className="text-muted-foreground" />
      <Menu icon={PlusIcon} label={label("add")} align="end" compact disabled={disabled}>
        <DropdownMenuItem onClick={() => onDialog("import")}>{label("import")}</DropdownMenuItem>
        {blender && <DropdownMenuItem onClick={() => onDialog("newScene")}>{label("newScene")}</DropdownMenuItem>}
        {freecad && <DropdownMenuItem onClick={() => onDialog("newPart")}>{label("newPart")}</DropdownMenuItem>}
      </Menu>
    </div>
    <div ref={tree} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
      {rows.flat().some(Boolean) ? rows : <p className="px-2 text-xs text-muted-foreground">{label("noMatch")}</p>}
    </div>
  </section>
})

export function Detail({ name, children }: { name: string; children: ReactNode }) {
  return <div className="flex min-w-0 items-baseline justify-between gap-2 text-[13px]">
    <span className="shrink-0 text-muted-foreground">{name}</span><span className="min-w-0 truncate text-right tabular-nums">{children}</span>
  </div>
}

const swatches = ["#F87530", "#FFCB52", "#D9D1BD", "#25292F", "#457599", "#639681"]
function FinishEditor({ props, objects }: { props: Props; objects: SceneObject[] }) {
  const { source, local, studio, onLocal, tool, onDialog, onTool } = props
  const { label, title } = useLabels()
  const project = studio.project!
  const first = objects[0]
  const ids = objects.map(o => o.id)
  const sourceId = source!.id
  const finish = { ...first.material, ...local?.material }
  const color = finish.color ?? "#D9D1BD"
  const [text, setText] = useState<string>()
  const transform = tool === "move" || tool === "rotate" || tool === "scale"
  const pose = local?.pose ?? { position: first.position, rotation: first.rotation, scale: first.scale }
  const field = tool === "rotate" ? "rotation" : tool === "move" ? "position" : "scale"
  const [confirm, setConfirm] = useState(false)
  const edit = (material: typeof finish) => onLocal({ ...local, sourceId, ids, material: { ...local?.material, ...material } })
  const heading = objects.length === 1 ? title(first.name) : label("selected", { count: objects.length })
  const disabled = studio.pending || !studio.catalog.engines.includes("blender") || !!studio.compare
  const apply = async (remove = false) => {
    const edits = ids.map(objectId => remove ? { op: "remove", objectId } : {
      op: "update", objectId, material: local?.material, bevel: local?.bevel, ...local?.pose,
    })
    const result = await studio.mutate("edit_scene", { ...expected(project), draftId: project.draft?.id, sourceId: source?.id, edits,
      summary: label(remove ? "remove" : transform ? tool : "surface") + " · " + heading })
    if (result) onLocal()
  }
  return <>
    <div className="flex items-center justify-between gap-1">
      <h3 className="text-sm font-medium">{label(transform ? tool : "surface")}</h3>
      <div className="flex gap-0.5">
        {local && <Action icon={Undo2Icon} label={label("revert")} id="reset-preview" onClick={() => onLocal()} />}
        <Action icon={PlusIcon} label={label("primitive")} id="add-object" disabled={disabled || !!local} onClick={() => onDialog("primitive")} />
        <Action icon={Trash2Icon} label={label("remove")} disabled={disabled || !!local || objects.length === source?.objects?.length} onClick={() => setConfirm(!confirm)} />
      </div>
    </div>
    {confirm ? <div className="flex gap-2">
      <Button variant="outline" onClick={() => setConfirm(false)}>{label("cancel")}</Button>
      <Button variant="destructive" onClick={() => void apply(true)}>{label("remove")}</Button>
    </div> : transform ? <>
      <div className="grid gap-3">{pose[field].map((n, i) => <NumberField key={i} value={n} min={field === "scale" ? 0.001 : undefined}
        label={"XYZ"[i]} suffix={field === "scale" ? "×" : field === "rotation" ? "°" : "mm"}
        onChange={value => {
          const coords = [...pose[field]]
          coords[i] = value
          onLocal({ ...local, sourceId, ids, pose: { ...pose, [field]: coords } })
        }} />)}</div>
      <NumberField label={label("bevel")} value={local?.bevel ?? first.bevel} min={0} onChange={bevel => onLocal({ ...local, sourceId, ids, bevel })} />
      <Button variant="ghost" size="sm" className="justify-start" onClick={() => onTool("material")}>{label("surface")}<ChevronRightIcon /></Button>
    </> : <>
      <div className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{label("color")}</span>
          <div className="flex items-center rounded-lg bg-muted px-2">
            <input type="color" aria-label={label("color")} value={color} className="size-4 cursor-pointer rounded-full border-none bg-transparent p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch-wrapper]:p-0"
              onChange={e => { setText(undefined); edit({ color: e.target.value.toUpperCase() }) }} />
            <Input value={text ?? color} aria-label="HEX" maxLength={7} className="h-8 w-20 border-none bg-transparent pl-2 font-mono text-xs uppercase shadow-none"
              onChange={e => { const value = e.target.value.toUpperCase(); setText(value); if (/^#[0-9A-F]{6}$/.test(value)) edit({ color: value }) }}
              onBlur={() => setText(undefined)} />
          </div>
        </div>
        <div className="flex items-center justify-between gap-1">
          {swatches.map(option => <button key={option} type="button" className={cn("grid size-7 place-items-center rounded-full ring-foreground outline-offset-4 transition-transform active:scale-95 pointer-coarse:size-10 motion-reduce:transition-none",
            color.toUpperCase() === option && "ring-1 ring-offset-2 ring-offset-background")}
            style={{ backgroundColor: option }} aria-label={option} aria-pressed={color.toUpperCase() === option} onClick={() => { setText(undefined); edit({ color: option }) }} />)}
        </div>
      </div>
      <ModelSlider label={label("roughness")} value={Number((finish.roughness ?? 0.5).toFixed(2))} min={0} max={1} step={0.01} onChange={roughness => edit({ roughness })} />
      <ModelSlider label={label("metallic")} value={Number((finish.metallic ?? 0).toFixed(2))} min={0} max={1} step={0.01} onChange={metallic => edit({ metallic })} />
    </>}
    {objects.length > 1 && <p className="text-xs text-muted-foreground">{label("multiHint")}</p>}
    {disabled && !studio.catalog.engines.includes("blender") && <p className="text-xs text-muted-foreground">{label("noWorker")}</p>}
    {!confirm && <div className="sticky -bottom-4 mt-auto bg-background pt-1 pb-4">
      <Button className="w-full rounded-lg text-[13px] pointer-coarse:h-11" data-action="finish" disabled={disabled || !local ||
        ![...pose.position, ...pose.rotation, ...pose.scale, local?.bevel ?? 0].every(Number.isFinite)} onClick={() => void apply()}>
        <span className="truncate">{label("applyTo", { name: heading })}</span>
      </Button>
    </div>}
  </>
}

function Dimensions({ props, design, hole }: { props: Props; design: Plate; hole?: Hole }) {
  const { studio, source, tool, onPick, onTool } = props
  const { label, title } = useLabels()
  const project = studio.project!
  const original = project.head.sources.find(item => item.id === source?.id)?.design?.holes.find(item => item.id === hole?.id)
  const [diameter, setDiameter] = useState(hole?.diameter ?? 4.2)
  const [size, setSize] = useState(design)
  const [adding, setAdding] = useState(tool === "hole" && !hole)
  const [x, setX] = useState(design.length / 2)
  const [y, setY] = useState(design.width / 2)
  const values = { diameter, size, adding, x, y }
  const recovery = useRecordDraft<typeof values>("design", JSON.stringify(["dimensions", studio.session.cwd, project.projectId, source?.id, hole?.id]),
    (saved, changed) => {
      if (changed) return
      setSize(saved.size)
      setAdding(saved.adding)
      setDiameter(saved.diameter)
      setX(saved.x)
      setY(saved.y)
    }, { base: project.draft?.id ?? project.head.id })
  const change = (patch: Partial<typeof values>) => {
    const next = { ...values, ...patch }
    setSize(next.size)
    setAdding(next.adding)
    setDiameter(next.diameter)
    setX(next.x)
    setY(next.y)
    recovery.save(next)
  }
  const linked = design.holes.filter(h => h.group === hole?.group)
  const other = design.holes.find(h => h.id !== hole?.id)
  const disabled = studio.pending || !studio.catalog.engines.includes("freecad") || !!studio.compare || !!project.native
  const args = { ...expected(project), sourceId: source!.id, draftId: project.draft?.id }
  const submit = async (scope: "detach_selected" | "shared") => {
    if (!hole) return
    try {
      const result = await call<{ impactHash: string }>(studio.session, "inspect_design", {
        projectId: project.projectId, sourceId: source!.id, featureId: hole.id, draftId: project.draft?.id,
      })
      const updated = await studio.mutate("set_parameters", { ...args, featureId: hole.id, scope, impactHash: result.impactHash,
        values: { diameter: { value: diameter, unit: "mm" } }, summary: title(hole.name) + " · Ø " + shortNumber(diameter) + " mm" })
      if (updated) recovery.clear()
    } catch (error) { studio.onError(error) }
  }
  const update = async () => {
    const next = adding ? { ...design, holes: [...design.holes, { name: label("hole") + " " + (design.holes.length + 1), x, y, diameter }] } : size
    const result = await studio.mutate("edit_features", { ...args, design: next, summary: label(adding ? "addHole" : "dimensions") })
    if (result) recovery.clear()
    const created = result?.draft?.sources.find(s => s.id === source!.id)?.design?.holes.at(-1)
    if (result && adding && created) { setAdding(false); onPick({ sourceId: source!.id, featureId: created.id }) }
  }
  if (adding) return <>
    <h3 className="text-sm font-medium">{label("addHole")}</h3>
    <div className="grid grid-cols-2 gap-2"><NumberField label="X" min={0.001} value={x} onChange={x => change({ x })} />
      <NumberField label="Y" min={0.001} value={y} onChange={y => change({ y })} /></div>
    <NumberField label={label("diameter")} min={0.001} value={diameter} onChange={diameter => change({ diameter })} />
    <Button disabled={disabled || ![x, y, diameter].every(v => v > 0)} onClick={() => void update()}>{label("preview")}</Button>
    <Button variant="outline" onClick={() => { recovery.clear(); setAdding(false) }}>{label("cancel")}</Button>
  </>
  if (!hole || tool === "dimensions") return <>
    <h3 className="text-sm font-medium">{label("base")}</h3>
    {(["length", "width", "height"] as const).map(axis => <NumberField key={axis} label={label(axis)} value={size[axis]} min={0.001}
      onChange={v => change({ size: { ...size, [axis]: v } })} />)}
    <Button disabled={disabled || ![size.length, size.width, size.height].every(n => n > 0)} data-action="dimensions-update" onClick={() => void update()}>{label("preview")}</Button>
    <Button variant="outline" onClick={() => setAdding(true)} disabled={disabled}><PlusIcon />{label("addHole")}</Button>
  </>
  const invalid = disabled || !(diameter > 0) || hole.diameter === diameter
  return <>
    {!props.mobile && <div className="flex items-center justify-between gap-1"><h3 className="truncate text-sm font-medium">{title(hole.name)}</h3>
      <Action icon={PlusIcon} label={label("addHole")} disabled={disabled} onClick={() => setAdding(true)} /></div>}
    <NumberField label={label("diameter")} min={0.001} value={diameter} onChange={diameter => change({ diameter })} original={original && label("original") + " " + shortNumber(original.diameter) + " mm"} />
    {other && <Detail name={label("pitch")}>{shortNumber(Math.hypot(other.x - hole.x, other.y - hole.y))} mm</Detail>}
    <div className="grid gap-2 border-t pt-3 text-[13px]">
      <span className="flex items-center gap-2"><Link2Icon className="size-4 text-usage-series-1" />{linked.length > 1 ? label("linked", { count: linked.length }) : label("independent")}</span>
      {linked.length > 1 && !props.mobile && <p className="text-xs text-muted-foreground">{label("scope")}</p>}
    </div>
    <div className="sticky -bottom-4 mt-auto grid gap-2 bg-background pt-1 pb-4">
      <Button className="w-full rounded-lg text-[13px] pointer-coarse:h-11" data-action="detach" disabled={invalid} onClick={() => void submit("detach_selected")}>{label(linked.length > 1 ? "detach" : "preview")}</Button>
      {linked.length > 1 && <Button className="w-full rounded-lg text-[13px] pointer-coarse:h-11" variant="outline" data-action="shared" disabled={invalid} onClick={() => void submit("shared")}>{label("shared", { count: linked.length })}</Button>}
      {project.native && <p className="text-xs text-muted-foreground">{label("nativeOpen")}</p>}
      {!props.mobile && <Button size="xs" variant="ghost" className="text-xs text-muted-foreground" onClick={() => onTool("dimensions")}>{label("dimensions")}</Button>}
    </div>
  </>
}

function Properties(props: Props) {
  const { studio, source, picks, space, onReference, onSpace, onDialog } = props
  const { label, selected } = useLabels()
  const pick = picks[0]
  if (!source) return <p className="text-xs text-muted-foreground">{label("choosePart")}</p>
  const obj = source.objects?.find(o => o.id === pick?.objectId)
  const hole = source.design?.holes.find(h => h.id === pick?.featureId)
  const objects = source.objects?.filter(o => picks.some(p => p.sourceId === source.id && p.objectId === o.id))
  if (space === "studio" && objects?.length === picks.length && objects?.length) return <FinishEditor props={props} objects={objects} />
  if (space === "cad" && source.design && picks.length === 1) return <Dimensions props={props} design={source.design} hole={hole} />
  return <>
    <h3 className="truncate text-sm font-medium">{picks.length > 1 ? label("selected", { count: picks.length }) : selected(source, pick)}</h3>
    <Detail name={label("sourceType")}>{engineName(source.engine)} {source.engineVersion}</Detail>
    {source.geometry && <>
      <Detail name={label("solid")}>{source.geometry.solids}</Detail><Detail name={label("volume")}>{shortNumber(source.geometry.volume)} mm³</Detail>
      <Detail name={label("faces")}>{source.geometry.faces}</Detail>
      {hole && <Detail name={label("diameter")}>{shortNumber(hole.diameter)} mm</Detail>}
      {!source.design && <p className="text-xs leading-5 text-muted-foreground">{label("locked")}</p>}
    </>}
    {source.objects && <Detail name={label("objects")}>{source.objects.length}</Detail>}
    {obj && <>
      <Detail name={label("bounds")}>{obj.dimensions.map(shortNumber).join(" × ")} mm</Detail>
      {obj.material.color && <Detail name={label("color")}><span className="mr-1.5 inline-block size-3 rounded-full" style={{ backgroundColor: obj.material.color }} />{obj.material.color}</Detail>}
    </>}
    <Detail name={label("units")}>{source.unit === "unknown" ? label("unknown") : source.unit === "file" ? label("fromFile") : source.unit}</Detail>
    {picks.length > 1 && <p className="text-xs text-muted-foreground">{label("multiHint")}</p>}
    <div className="mt-auto grid gap-2 pb-3">
      {source.engine !== "viewer" && space !== (source.engine === "blender" ? "studio" : "cad") &&
        <Button variant="outline" onClick={() => onSpace(source.engine === "blender" ? "studio" : "cad")}>{label(source.engine === "blender" ? "toStudio" : "toCad")}</Button>}
      {space === "studio" && source.engine === "blender" && <Button disabled={studio.pending} onClick={() => onDialog("primitive")}><PlusIcon />{label("primitive")}</Button>}
      <Button onClick={onReference}><MessageSquarePlusIcon />{label("reference")}</Button>
    </div>
  </>
}

export function Inspector(props: Props) {
  const { label, selected, changeTitle } = useLabels()
  const reduced = useReducedMotion()
  const { mobile, narrow, source, history, studio, picks, onClose, expanded, toggle } = props
  const [tree, setTree] = useState(false)
  // Keep key and pointer handlers current, including the local preview guard,
  // without reconciling the entire tree on every slider or color input.
  const latest = useRef(props)
  useLayoutEffect(() => { latest.current = props })
  const treeEvents = useMemo<Pick<TreeProps, "onPick" | "onHide" | "onDialog">>(() => ({
    onPick: (pick, additive) => { latest.current.onPick(pick, additive); setTree(false) },
    onHide: ids => latest.current.onHide(ids),
    onDialog: name => latest.current.onDialog(name),
  }), [])
  const draft = studio.project?.draft
  const showTree = !mobile || tree
  const heading = history ? label("history") : mobile && !tree ? selected(source, picks[0]) : label("parts")
  const propertyKey = [source?.preview.digest, ...picks.map(p => p.objectId ?? p.featureId ?? p.sourceId)].join("-")
  return <motion.aside aria-label={label("inspector")} data-inspector=""
    initial={reduced || !narrow ? false : { opacity: 0, x: mobile ? 0 : 16, y: mobile ? 18 : 0 }}
    animate={{ opacity: 1, x: 0, y: 0 }} transition={{ duration: reduced ? 0 : 0.2, ease: EASE_OUT }}
    className={cn("relative z-20 flex min-h-0 min-w-0 shrink-0 flex-col bg-background",
      mobile ? "w-full rounded-t-2xl border-t shadow-sm" : "w-[268px] border-l", narrow && !mobile && "absolute inset-y-0 right-0 w-[288px] shadow-lg")}
    style={mobile ? { height: expanded ? "75%" : "clamp(48%, 350px, 58%)" } : undefined}>
    {(narrow || history) && <div className="flex shrink-0 items-center gap-1 border-b px-3 py-1.5">
      <h3 className="min-w-0 flex-1 truncate pl-1 text-sm font-medium">{heading}</h3>
      {mobile && !history && <Action label={label(tree ? "details" : "parts")} icon={tree ? FileBoxIcon : BoxIcon} onClick={() => setTree(!tree)} />}
      {mobile && <Action icon={expanded ? ChevronsDownIcon : ChevronsUpIcon} label={label(expanded ? "collapse" : "expand")} onClick={toggle} />}
      <Action label={label("close")} icon={XIcon} onClick={onClose} />
    </div>}
    {history ? <History studio={studio} /> : <>
      {showTree && <Tree {...treeEvents} sources={props.sources} picks={picks} hidden={props.hidden} space={props.space}
        disabled={studio.pending || !!studio.compare} blender={studio.catalog.engines.includes("blender")} freecad={studio.catalog.engines.includes("freecad")} />}
      {draft && <div className="grid shrink-0 gap-2 border-b bg-muted/40 px-4 py-2 text-xs">
        <span className="line-clamp-2 wrap-anywhere">{draft.changes.map(changeTitle).join(" · ")}</span>
        <div className="flex gap-1"><Button size="sm" className="flex-1 text-xs" data-action="apply" disabled={studio.pending || !!props.local} onClick={() => void studio.commit()}>
          <CheckIcon />{label("apply")}</Button><Button size="sm" variant="ghost" className="text-xs" disabled={studio.pending || !!props.local} onClick={() => props.onDialog("discard")}>{label("discard")}</Button></div>
      </div>}
      <div key={propertyKey} className={cn("flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 py-4", mobile && "gap-3 pt-3")}>
        <Properties {...props} />
      </div>
    </>}
  </motion.aside>
}
