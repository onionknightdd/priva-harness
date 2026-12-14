import { useEffect, useMemo, useState } from "react"
import { Check, ChevronRight, List, ListTree, Minus, Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FileTreeFolderIcon } from "@/features/file-browser/components/file-tree-folder-icon"
import { FileTypeIcon } from "@/features/file-browser/components/file-type-icon"
import type { GitChange } from "@/lib/api/git-repository"
import { cn } from "@/lib/utils"
import { buildChangeTree, fileName, firstTreeChange, groupGitChanges, type ChangeDirectory } from "./git-data"
import { GitList } from "./git-list"
import type { GitChangeArea, GitSelection } from "./git-panels"
import { gitStatusClass } from "./git-status-style"
import { GitEmpty, GitIconButton, GitSearch } from "./git-ui-primitives"
import { useGitText } from "./git-ui-text"
import type { GitRepositoryController } from "./use-git-repository"

const areas = ["conflicted", "staged", "unstaged", "untracked"] as const

type ListProps = {
  controller: GitRepositoryController
  selection: GitSelection | null
  onSelectionChange: (selection: GitSelection | null) => void
}

type Group = { area: GitChangeArea; changes: GitChange[]; directory: ChangeDirectory }
type Row = { key: string; area: GitChangeArea; depth: number } & (
  | { kind: "group"; changes: GitChange[] }
  | { kind: "folder"; title: string; label: string }
  | { kind: "file"; change: GitChange }
)

function visibleRows(groups: Group[], collapsed: Set<string>) {
  const rows: Row[] = []
  function visit(area: GitChangeArea, directory: ChangeDirectory, depth: number) {
    for (const child of directory.directories.values()) {
      let folder = child
      let label = child.name
      while (folder.directories.size === 1 && !folder.files.length) {
        folder = folder.directories.values().next().value!
        label += `/${folder.name}`
      }
      const key = `${area}:folder:${folder.path}`
      rows.push({ kind: "folder", key, area, title: folder.path, label, depth })
      if (!collapsed.has(key)) visit(area, folder, Math.min(6, depth + 1))
    }
    for (const change of directory.files) rows.push({ kind: "file", key: `${area}:file:${change.path}`, area, change, depth })
  }
  for (const { area, changes, directory } of groups) {
    rows.push({ kind: "group", key: area, area, changes, depth: 0 })
    if (!collapsed.has(area)) visit(area, directory, 0)
  }
  return rows
}

function ChangeRow({ row, selection, onSelectionChange, controller, tree, filtered, expanded, toggle }: ListProps & {
  row: Row; tree: boolean; filtered: boolean; expanded: boolean; toggle: () => void
}) {
  const { area } = row
  const text = useGitText()
  const unstage = area === "staged"
  const action = unstage ? "unstage" : "stage"
  const icon = unstage ? <Minus /> : <Plus />
  const bulkLabel = filtered ? unstage ? text.unstageFiltered : text.stageFiltered : unstage ? text.unstageAll : text.stageAll
  const busy = Boolean(controller.busy)
  const statusLabels: Record<string, string> = {
    "!": text.conflicted, "?": text.untracked, A: text.added, D: text.deleted, R: text.renamed, C: text.copied, T: text.typeChanged,
  }

  if (row.kind === "file") {
    const { change } = row
    const status = area === "conflicted" ? "!" : area === "untracked" ? "?" : unstage ? change.indexStatus : change.worktreeStatus
    const selected = selection?.kind === "change" && selection.path === change.path && selection.area === area
    const parent = change.path.slice(0, Math.max(0, change.path.lastIndexOf("/")))
    const name = fileName(change.path)
    const statusLabel = statusLabels[status] ?? text.modified
    return <div key={change.path} className={cn("group/git-file flex h-[26px] items-center gap-1 rounded-md pl-6 text-xs", selected ? "bg-git-head/10" : "hover:bg-sidebar-accent")}>
      <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-pressed={selected} title={change.originalPath ? `${change.originalPath} → ${change.path}` : change.path}
        onClick={() => onSelectionChange({ kind: "change", area, path: change.path })}>
        <FileTypeIcon name={name} path={change.path} />
        <span className={cn("min-w-0 truncate", selected && "font-medium text-git-head", status === "D" && "line-through decoration-status-error/60")}>{name}</span>
        {!tree && parent && <span className="max-w-[45%] truncate text-[11px] text-muted-foreground">{parent}</span>}
        <span className={cn("ml-auto w-4 shrink-0 text-center font-mono text-xs font-semibold brightness-75 dark:brightness-100", gitStatusClass(status))} title={statusLabel} aria-label={statusLabel}>{status}</span>
      </button>
      <GitIconButton label={`${unstage ? text.unstage : text.stage}: ${change.path}`} disabled={busy}
        className={cn("text-muted-foreground motion-reduce:transition-none", !selected && "opacity-0 group-hover/git-file:opacity-100 group-focus-within/git-file:opacity-100 pointer-coarse:opacity-100")}
        onClick={() => void controller.perform({ action, paths: [change.path] })}>{icon}</GitIconButton>
    </div>
  }

  return <div className={cn("flex items-center gap-1", row.kind === "folder" ? "h-[26px]" : "h-8")}>
    <Button variant="ghost" size="xs" className="h-full min-w-0 flex-1 justify-start gap-1.5 px-1 aria-expanded:bg-transparent aria-expanded:hover:bg-sidebar-accent"
      title={row.kind === "folder" ? row.title : undefined} aria-expanded={expanded} onClick={toggle}>
      <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none", expanded && "rotate-90")} />
      {row.kind === "folder" ? <>
        <FileTreeFolderIcon expanded={expanded} />
        <span className="truncate font-normal">{row.label}</span>
      </> : <>
        <span className={cn("font-semibold", area === "conflicted" && "text-status-error")}>{text[area]}</span>
        <span className="font-normal text-muted-foreground tabular-nums">{row.changes.length}</span>
      </>}
    </Button>
    {row.kind === "group" && area !== "conflicted" && <GitIconButton className="text-muted-foreground" label={bulkLabel} disabled={busy}
      onClick={() => void controller.perform({ action, paths: row.changes.map((change) => change.path) })}>{icon}</GitIconButton>}
  </div>
}

export function GitChanges({ changes, controller, selection, onSelectionChange, autoSelect, active }: ListProps & { changes: GitChange[]; autoSelect: boolean; active: boolean }) {
  const text = useGitText()
  const [query, setQuery] = useState("")
  const [tree, setTree] = useState(true)
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const search = query.trim().toLocaleLowerCase()
  const groups = useMemo(() => {
    if (!active) return []
    const matches = search ? changes.filter((change) => change.path.toLocaleLowerCase().includes(search)
      || change.originalPath?.toLocaleLowerCase().includes(search)) : changes
    const byArea = groupGitChanges(matches)
    return areas.filter((area) => byArea[area].length).map((area) => ({
      area, changes: byArea[area], directory: buildChangeTree(byArea[area], tree),
    }))
  }, [active, changes, search, tree])
  const rows = useMemo(() => visibleRows(groups, collapsed), [groups, collapsed])
  function toggle(key: string) {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  useEffect(() => {
    if (!autoSelect) return
    if (selection?.kind === "change" && groups.some((group) => group.changes.some((change) => change.path === selection.path))) return
    const first = groups[0] && firstTreeChange(groups[0].directory)
    if (first) onSelectionChange({ kind: "change", area: groups[0].area, path: first.path })
    else if (selection) onSelectionChange(null)
  }, [autoSelect, groups, selection, onSelectionChange])

  return <>
    <div className="flex shrink-0 items-center gap-1.5 px-2.5 py-2">
      <GitSearch label={text.searchFiles} value={query} onChange={(value) => { setQuery(value); setCollapsed(new Set()) }} />
      <GitIconButton label={tree ? text.list : text.tree} onClick={() => setTree(!tree)} className="size-7 text-muted-foreground">{tree ? <List /> : <ListTree />}</GitIconButton>
    </div>
    <GitList key={search} active={active} items={rows} itemKey={(row) => row.key} height={(row) => row.kind === "group" ? 32 : 26}
      className="min-h-0 flex-1 overflow-auto overscroll-contain px-1.5 pb-3"
      footer={!groups.length && (search ? <GitEmpty icon={<Search />} title={text.noFiles} /> : <GitEmpty icon={<Check className="text-status-success" />} title={text.clean}>{text.cleanDescription}</GitEmpty>)}>
      {(row) => <div style={{ paddingLeft: row.depth * 15, background: row.depth ? "repeating-linear-gradient(90deg, transparent 0 10px, var(--border) 10px 11px, transparent 11px 15px) 0 0 / " + row.depth * 15 + "px 100% no-repeat" : undefined }}>
        <ChangeRow row={row} controller={controller} selection={selection} onSelectionChange={onSelectionChange}
          tree={tree} filtered={Boolean(search)} expanded={!collapsed.has(row.key)} toggle={() => toggle(row.key)} />
      </div>}
    </GitList>
  </>
}
