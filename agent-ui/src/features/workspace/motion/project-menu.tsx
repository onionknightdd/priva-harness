import { useRecordDraft } from "@/features/drafts/use-record-draft"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CheckIcon, ChevronDownIcon, FilmIcon, FolderOpenIcon, MessageSquarePlusIcon, MessagesSquareIcon, LoaderCircleIcon, PencilIcon, PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import type { Project } from "./api"

export type ProjectAction = "rename" | "delete"
export type ProjectChange = { title: string } | { confirmed: true }

export function ProjectMenu({ projects, current, busy, action, deleteBlocked, error, onPanel, onSelect, onChange, onBrowse, onReturn, standalone, onReference }: {
  onBrowse: () => void
  onReturn?: () => void
  standalone?: string
  onReference?: () => void
  projects: Project[]
  current?: Project
  busy: boolean
  action?: ProjectAction
  deleteBlocked?: string
  error: string
  onPanel: (panel?: ProjectAction | "new") => void
  onSelect: (id: string) => void
  onChange: (change: ProjectChange) => void
}) {
  const { t } = useTranslation()
  const label = (key: string) => t("workspace.motion." + key)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState("")
  const recovery = useRecordDraft<string>("form", action === "rename" && current ? "motion-rename:" + current.id : undefined, setDraft)
  const title = draft.trim()
  const canSave = !busy && !!title && title !== current?.title
  const dismiss = (open: boolean) => { if (!open && !busy) onPanel() }
  const feedback = error && <p role="alert" className="text-sm wrap-anywhere text-destructive">{error}</p>
  const progress = busy && <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />

  return <>
    <DropdownMenu>
      <DropdownMenuTrigger ref={trigger} render={<Button variant="ghost" size="sm" className="min-w-0 shrink gap-1.5 px-1.5" />}
        aria-label={label("switch")} title={current?.title} disabled={busy}>
        <FilmIcon className="hidden @min-[420px]/workbench:block" />
        <span className="truncate">{current?.title ?? label("project")}</span><ChevronDownIcon className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60 max-w-[85vw]">
        {standalone && <p title={standalone} className="truncate px-2 py-1.5 text-xs text-muted-foreground">{label("independent")} · {standalone}</p>}
        {onReturn && <DropdownMenuItem onClick={onReturn}><MessagesSquareIcon />{label("sessionProjects")}</DropdownMenuItem>}
        <DropdownMenuItem onClick={onBrowse}><FolderOpenIcon />{label("openDirectory")}</DropdownMenuItem>
        {standalone && <DropdownMenuItem disabled={!current || !onReference} onClick={onReference}>
          <MessageSquarePlusIcon />{label("reference")}
        </DropdownMenuItem>}
        {standalone && !onReference && <p className="px-2 py-1 text-xs text-muted-foreground">{label("enableToReference")}</p>}
        <DropdownMenuItem onClick={() => onPanel("new")}><PlusIcon />{label("new")}</DropdownMenuItem>
        <DropdownMenuSeparator />
        {projects.map(project => <DropdownMenuItem key={project.id} onClick={() => {
          if (project.id !== current?.id) onSelect(project.id)
        }}>
          <span className="min-w-0 flex-1 truncate">{project.title}</span>{project.id === current?.id && <CheckIcon />}
        </DropdownMenuItem>)}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!current} onClick={() => {
          if (!current) return
          setDraft(current.title)
          onPanel("rename")
        }}><PencilIcon />{label("renameCurrent")}</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" disabled={!current || !!deleteBlocked} onClick={() => onPanel("delete")}>
          <Trash2Icon />{label("deleteCurrent")}
        </DropdownMenuItem>
        {deleteBlocked && <p className="px-2 pb-1.5 pl-8 text-xs text-muted-foreground">{deleteBlocked}</p>}
      </DropdownMenuContent>
    </DropdownMenu>

    <Dialog open={action === "rename"} onOpenChange={dismiss}>
      <DialogContent initialFocus={input} finalFocus={trigger} showCloseButton={!busy} className="max-h-[90dvh] gap-4 overflow-auto">
        <DialogHeader><DialogTitle>{label("rename")}</DialogTitle></DialogHeader>
        <form className="grid min-w-0 gap-5" onSubmit={event => {
          event.preventDefault()
          if (canSave) onChange({ title })
        }}>
          <label className="grid min-w-0 gap-1.5 text-xs font-medium">{label("name")}
            <Input ref={input} required maxLength={100} value={draft} disabled={busy}
              onFocus={event => event.currentTarget.select()} onChange={event => { setDraft(event.target.value); recovery.save(event.target.value) }} />
          </label>
          {feedback}
          <DialogFooter className="flex-row justify-end">
            <DialogClose disabled={busy} render={<Button type="button" variant="outline" />}>{label("dismiss")}</DialogClose>
            <Button type="submit" disabled={!canSave}>{progress}{label("save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <AlertDialog open={action === "delete"} onOpenChange={dismiss}>
      <AlertDialogContent initialFocus={cancel} finalFocus={trigger}
        className="max-h-[90dvh] w-[calc(100%-2rem)] gap-5 overflow-auto data-[size=default]:max-w-md data-[size=default]:sm:max-w-md">
        <AlertDialogHeader className="min-w-0 place-items-start gap-3 text-left">
          <AlertDialogTitle className="flex min-w-0 items-start gap-2">
            <TriangleAlertIcon aria-hidden className="mt-1 size-5 shrink-0 text-destructive" />
            <span className="min-w-0 wrap-anywhere">{t("workspace.motion.deleteTitle", { name: current?.title })}</span>
          </AlertDialogTitle>
          <AlertDialogDescription render={<div />} className="grid gap-2 text-pretty">
            <p>{label("deleteIncludes")}</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>{label("deleteMedia")}</li>
              <li>{label("deleteVersions")}</li>
              <li>{label("deleteExports")}</li>
            </ul>
            <p className="text-foreground">{label("deleteWarning")}</p>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {feedback || (deleteBlocked && <p role="status" className="text-sm text-muted-foreground">{deleteBlocked}</p>)}
        <AlertDialogFooter className="flex-row flex-wrap justify-end">
          <AlertDialogCancel ref={cancel} disabled={busy}>{label("dismiss")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={busy || !!deleteBlocked} onClick={() => onChange({ confirmed: true })}>
            {progress}{label("deletePermanently")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>
}
