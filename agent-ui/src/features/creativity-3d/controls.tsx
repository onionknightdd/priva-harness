import { useState, type ReactNode, type MouseEvent } from "react"
import { BoxIcon, CheckIcon, ChevronDownIcon, DownloadIcon, EllipsisIcon, FileBoxIcon, FolderOpenIcon, HistoryIcon, ImportIcon, LayersIcon, PanelRightIcon, PencilRulerIcon, PlusIcon, Redo2Icon, Undo2Icon, type LucideIcon } from "lucide-react"
import { Tabs, TabsList, TabsTrigger } from "@/components/motion/tabs"
import { Button } from "@/components/ui/button"
import { TooltipHint } from "@/components/ui/tooltip"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { spaceName, type Space } from "./api"
import { CreativityIcon } from "./creativity-icon"
import { useLabels } from "./labels"
import type { ProjectController } from "./use-project"

const spaces = { viewer: { label: spaceName.viewer, Icon: BoxIcon }, studio: { label: spaceName.studio, Icon: LayersIcon }, cad: { label: spaceName.cad, Icon: PencilRulerIcon } }
export type DialogName = "import" | "studio" | "cad" | "sample" | "export" | "discard" | "primitive" | "newPart" | "newScene" | "directory"
export function Action({ icon: Icon, label, onClick, selected, disabled, className, id }: {
  icon: LucideIcon; label: string; onClick: (event: MouseEvent) => void; selected?: boolean; disabled?: boolean; className?: string; id?: string
}) {
  return <TooltipHint content={label}>
    <Button type="button" data-action={id} aria-label={label} aria-pressed={selected} disabled={disabled} variant={selected ? "default" : "ghost"}
      size="icon-sm" className={cn("rounded-lg pointer-coarse:size-11", !selected && "text-foreground/80", className)} onClick={onClick}>
      <Icon strokeWidth={1.75} />
    </Button>
  </TooltipHint>
}

export function Menu({ label, icon: Icon, children, compact, align = "start", disabled }: {
  label: string; icon: LucideIcon; children: ReactNode; compact?: boolean; align?: "start" | "end"; disabled?: boolean
}) {
  return <DropdownMenu>
    <DropdownMenuTrigger disabled={disabled} render={<Button size={compact ? "icon-sm" : "sm"} variant="outline" aria-label={label}
      className="gap-1.5 rounded-lg border-border/90 bg-background/95 text-xs font-medium shadow-xs pointer-coarse:min-h-11 pointer-coarse:min-w-11" />}>
      <Icon strokeWidth={1.75} />{!compact && label}
    </DropdownMenuTrigger>
    <DropdownMenuContent align={align} className="max-h-[min(70vh,32rem)] min-w-40 overflow-auto">{children}</DropdownMenuContent>
  </DropdownMenu>
}

export function Header({ studio, space, onSpace, onDialog, mobile, compact, inspector, onPanel, native, local }: {
  studio: ProjectController; space: Space; onSpace: (space: Space) => void; onDialog: (name: DialogName) => void
  mobile: boolean; compact: boolean; inspector: boolean; onPanel: (history: boolean) => void; native: boolean; local: boolean
}) {
  const { label } = useLabels()
  const { project, catalog, pending, open, restore, undoIds, redoIds, compare } = studio
  const [show, setShow] = useState(false)
  const blocked = pending || native || !!compare || local
  const undo = undoIds.at(-1)
  const redo = redoIds.at(-1)
  const disabled = blocked || Boolean(project?.draft || project?.native)
  return <header className={cn("relative z-20 grid shrink-0 items-center gap-x-2 border-b bg-background px-3 py-3",
    mobile ? "grid-cols-[minmax(0,1fr)_auto] gap-y-2 py-2" : "min-h-16 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]")}>
    <div className="flex min-w-0 items-center gap-1">
      <DropdownMenu open={show} onOpenChange={setShow}>
        <DropdownMenuTrigger disabled={pending || native || local} render={<Button variant="ghost" size="sm"
          className="min-w-0 gap-1 px-1 text-sm pointer-coarse:h-11" data-action="project-menu" />}>
          <CreativityIcon className="mr-1 size-4" /><span className="truncate">{project?.title ?? label("title")}</span>
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-[min(70vh,34rem)] w-64 overflow-y-auto">
          {catalog.projects.map(item => <DropdownMenuItem key={item.id} onClick={() => void open(item.id)}>
            <FileBoxIcon /><span className="min-w-0 flex-1 truncate">{item.title}</span><span className="text-xs text-muted-foreground">v{item.revision}</span>
            {project?.projectId === item.id && <CheckIcon />}
          </DropdownMenuItem>)}
          {!!catalog.projects.length && <DropdownMenuSeparator />}
          {(["studio", "cad", "sample"] as const).map(key => <DropdownMenuItem key={key} onClick={() => onDialog(key)} disabled={!catalog.engines.length}>
            <PlusIcon />{label(key === "studio" ? "newScene" : key === "cad" ? "newPart" : "sample")}
          </DropdownMenuItem>)}
          <DropdownMenuItem onClick={() => onDialog("import")}><ImportIcon />{label("import")}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => onDialog("directory")}><FolderOpenIcon />{label("browse")}</DropdownMenuItem>
          <div className="truncate px-2 pb-1 text-xs text-muted-foreground" title={studio.session.cwd}>{studio.session.cwd}</div>
        </DropdownMenuContent>
      </DropdownMenu>
      {project && <span className="text-xs tabular-nums text-muted-foreground">v{project.head.revision}</span>}
      {project && (!compact || project.draft || local) && <span className="ml-1 flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className={cn("size-1.5 rounded-full", local || project.draft ? "bg-status-warning" : "bg-status-success")} />
        {!compact && label(local ? "local" : project.draft ? "draft" : "saved")}
      </span>}
    </div>
    <Tabs variant="segment" value={space} onValueChange={value => onSpace(value as Space)}
      className={cn("min-w-0 justify-self-center", mobile && "col-span-2 row-start-2")}>
      <TabsList className="rounded-xl bg-muted p-1" aria-label={label("title")}>
        {(Object.keys(spaces) as Space[]).map(id => {
          const { label: name, Icon } = spaces[id]
          return <TabsTrigger key={id} value={id} disabled={native} indicatorClassName="rounded-lg bg-card shadow-xs"
            className={cn("gap-1.5 rounded-lg text-[13px] font-medium pointer-coarse:min-h-11 [&_[data-tabs-label]]:text-foreground",
              compact ? "px-2.5" : "px-4")}>
            <Icon className="size-3.5" strokeWidth={1.7} />{name}
          </TabsTrigger>
        })}
      </TabsList>
    </Tabs>
    <div className={cn("flex items-center justify-end gap-0.5", mobile && "col-start-2 row-start-1")}>
      {!compact && <>
        <Action label={label("undo")} icon={Undo2Icon} disabled={disabled || !undo} onClick={() => undo && void restore(undo, "undo")} />
        <Action label={label("redo")} icon={Redo2Icon} disabled={disabled || !redo} onClick={() => redo && void restore(redo, "redo")} />
        <Action label={label("history")} icon={HistoryIcon} disabled={native || !project || local} onClick={() => onPanel(true)} />
      </>}
      <Action label={label("inspector")} id="inspector" icon={PanelRightIcon} selected={inspector} className={cn(inspector && "bg-muted text-foreground shadow-none hover:bg-accent")}
        disabled={native || !project} onClick={() => onPanel(false)} />
      <Button disabled={blocked || !project?.head.sources.length} size="sm" aria-label={label("export")} data-action="export"
        className="ml-1 gap-2 rounded-lg px-3 text-[13px] pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => onDialog("export")}>
        <DownloadIcon className="size-3.5" />{!compact && label("export")}
      </Button>
      {compact && <Menu icon={EllipsisIcon} label={label("more")} align="end" compact disabled={!project || native}>
        <DropdownMenuItem disabled={disabled || !undo} onClick={() => undo && void restore(undo, "undo")}><Undo2Icon />{label("undo")}</DropdownMenuItem>
        <DropdownMenuItem disabled={disabled || !redo} onClick={() => redo && void restore(redo, "redo")}><Redo2Icon />{label("redo")}</DropdownMenuItem>
        <DropdownMenuItem disabled={local} onClick={() => onPanel(true)}><HistoryIcon />{label("history")}</DropdownMenuItem>
      </Menu>}
    </div>
  </header>
}

export function History({ studio }: { studio: ProjectController }) {
  const { label } = useLabels()
  const { project, compare, showComparison, restore, pending } = studio
  if (!project) return null
  return <div className="flex-1 overflow-y-auto">
    {[...project.history].reverse().map(version => {
      const latest = version.id === project.head.id
      return <section className={cn("space-y-2 border-b px-4 py-4", compare?.id === version.id && "bg-usage-series-1/5")} key={version.id}>
        <div className="flex justify-between text-xs text-muted-foreground"><span className="font-mono">v{version.revision}</span>
          <time dateTime={version.createdAt}>{new Date(version.createdAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}</time>
        </div>
        <div className="line-clamp-3 text-sm font-medium wrap-anywhere">{version.summary}</div>
        {latest ? <p className="text-xs text-status-success">{label("current")}</p> : <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="outline" disabled={pending} onClick={() => void showComparison(version.id)}>{label("compare")}</Button>
          <Button size="sm" variant="ghost" disabled={pending || !!project.draft || !!project.native} onClick={() => void restore(version.id)}>{label("restore")}</Button>
        </div>}
      </section>
    })}
  </div>
}
