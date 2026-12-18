import { useRecordDraft } from "@/features/drafts/use-record-draft"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CheckIcon, CornerDownLeftIcon, FilePlus2Icon, FolderOpenIcon, ImportIcon, LoaderCircleIcon, MessageSquarePlusIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DirectoryPickerDialog } from "@/features/project-directory/directory-picker-dialog"
import { cn } from "@/lib/utils"
import { localFiles, type Template } from "./api"

const templateKeys: Record<string, string> = { "product-promo": "promo", "decision-tree": "tree", "nyt-graph": "graph", "openmotion-welcome": "welcome" }

export type NewProject = { title: string; templateId?: string; files: File[]; directory?: string }

export function ProjectStart({ templates, busy, onCreate, onDraft, directory, initialPath }: {
  directory?: string
  initialPath?: string
  templates: Template[]
  busy: boolean
  onCreate: (project: NewProject) => void
  onDraft?: (text: string) => void
}) {
  const { t } = useTranslation()
  const label = (key: string) => t("workspace.motion." + key)
  const [title, setTitle] = useState<string>()
  const [templateId, setTemplateId] = useState("")
  const [folder, setFolder] = useState(directory)
  const [choosing, setChoosing] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const values = { title, templateId, folder }
  const recovery = useRecordDraft<typeof values>("form", "motion-create", value => {
    setTitle(value.title)
    setTemplateId(value.templateId)
    setFolder(value.folder)
  })
  const change = (patch: Partial<typeof values>) => {
    const next = { ...values, ...patch }
    setTitle(next.title)
    setTemplateId(next.templateId)
    setFolder(next.folder)
    recovery.save(next)
  }
  const input = useRef<HTMLInputElement>(null)
  const choice = label(templateKeys[templateId] ?? "blank")
  const name = title ?? (files[0]?.name.replace(/\.[^.]+$/, "").slice(0, 100) || choice)
  const disabled = busy || !name.trim() || (directory !== undefined && !folder)
  return <form className="@container" onSubmit={event => {
    if (event.target !== event.currentTarget) return
    event.preventDefault()
    if (!disabled) onCreate({ title: name.trim(), templateId: templateId || undefined, files, directory: folder })
  }}>
    <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-5">
      <div className="grid grid-cols-1 gap-2">
        <div className="grid gap-2 @min-[292px]:grid-cols-2">
          <Button type="button" variant={templateId ? "outline" : "secondary"} aria-pressed={!templateId}
            className="h-10 gap-2 aria-pressed:ring-1 aria-pressed:ring-foreground/45" onClick={() => change({ templateId: "" })}>
            <FilePlus2Icon />{label("blank")}
          </Button>
          <Button variant="outline" className="h-10 gap-2" type="button" onClick={() => input.current?.click()}>
            <ImportIcon />{label("import")}
          </Button>
        </div>
        <input hidden ref={input} type="file" multiple accept="image/*,video/*,audio/*" onChange={event => {
          const selected = localFiles(event.currentTarget.files)
          if (selected.length) setFiles(selected)
          event.currentTarget.value = ""
        }} />
        {files.length > 0 && <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{files[0]?.name}{files.length > 1 && " +" + (files.length - 1)}</span>
          <Button size="icon-xs" type="button" variant="ghost" aria-label={label("clearFiles")} onClick={() => setFiles([])}><XIcon /></Button>
        </div>}
      </div>
      <fieldset className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-3.5">
        <legend className="mb-2.5 text-xs font-medium text-muted-foreground">{label("templates")}</legend>
        {templates.map(item => {
          const text = label(templateKeys[item.id])
          const selected = templateId === item.id
          return <Button key={item.id} type="button" variant="ghost" aria-pressed={selected} aria-label={text}
            className="group/template h-auto min-w-0 flex-col items-stretch gap-2 border-0 p-0 text-left hover:bg-transparent dark:hover:bg-transparent"
            onClick={() => change({ templateId: item.id })}>
            <span className={cn("relative block aspect-video overflow-hidden rounded-lg bg-muted ring-1 ring-border transition-[box-shadow] group-hover/template:ring-foreground/40 motion-reduce:transition-none",
              selected && "ring-2 ring-foreground ring-offset-2 ring-offset-background group-hover/template:ring-foreground")}>
              <img src={"/api/sandbox/motion/templates/" + item.id + "/poster"} alt="" className="size-full object-cover" decoding="async" />
              {selected && <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground shadow-xs">
                <CheckIcon className="size-3" />
              </span>}
            </span>
            <span className="flex min-w-0 items-baseline justify-between gap-1 text-xs">
              <span className="truncate">{text}</span><span className="text-muted-foreground tabular-nums">{item.duration}s</span>
            </span>
          </Button>
        })}
      </fieldset>
      <label className="grid gap-1.5 text-xs font-medium">{label("name")}
        <Input required value={name} maxLength={100} onChange={event => change({ title: event.target.value })} aria-label={label("name")} />
      </label>
      {directory !== undefined && <div className="grid min-w-0 gap-1.5 text-xs">
        <span className="font-medium">{label("directory")}</span>
        <Button type="button" variant="outline" className="w-full min-w-0 justify-start gap-2" title={folder}
          aria-label={label("chooseDirectory")} onClick={() => setChoosing(true)}>
          <FolderOpenIcon /><span className="truncate">{folder || label("chooseDirectory")}</span>
        </Button>
        <p className="text-muted-foreground">{label("independentHint")}</p>
        {choosing && <DirectoryPickerDialog open title={label("directory")} description={label("independentHint")}
          initialPath={folder || initialPath || ""} onOpenChange={setChoosing}
          onConfirm={path => { change({ folder: path }); setChoosing(false) }} />}
      </div>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {onDraft && !files.length && <Button type="button" variant="ghost" className="mr-auto" disabled={disabled} onClick={() =>
          onDraft(t("workspace.motion.prompt", { template: choice, brief: name.trim() }))}><MessageSquarePlusIcon />{label("draft")}</Button>}
        <Button type="submit" className="min-w-24" disabled={disabled}>
          {busy ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <CornerDownLeftIcon />}{label("create")}
        </Button>
      </div>
    </fieldset>
  </form>
}
