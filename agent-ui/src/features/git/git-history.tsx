import { memo, useEffect, useMemo, useState } from "react"
import { ChevronDown, Cloud, GitBranch, GitCommitHorizontal, GitMerge, History, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { readGitHistory, type GitBranch as Branch, type GitHistory, type GitHistoryScope, type GitRepository } from "@/lib/api/git-repository"
import { cn } from "@/lib/utils"
import { layoutGitGraph, type GraphRow } from "./git-graph"
import { GitList } from "./git-list"
import type { GitSelection } from "./git-panels"
import { GitEmpty, GitNotice, GitSearch } from "./git-ui-primitives"
import { useGitDates, useGitText } from "./git-ui-text"

const colors = ["var(--git-head)", "var(--status-running)", "var(--status-success)", "var(--status-warning)", "var(--context-mcp)", "var(--status-warm)"]
const laneColor = (column: number) => colors[column === 0 ? 0 : 1 + (column - 1) % (colors.length - 1)]
const laneCenter = (column: number) => 10 + column * 15

function revealLane(button: HTMLButtonElement, column: number) {
  const viewport = button.closest<HTMLElement>("[data-git-count]")
  const labels = button.lastElementChild
  if (!viewport || !labels) return
  const available = viewport.clientWidth - labels.clientWidth
  const position = laneCenter(column) + 14
  const offset = position - viewport.scrollLeft
  if (offset < 10 || offset > available - 10) viewport.scrollLeft = position - available / 2
}

function Tracks({ row, center }: { row: GraphRow; center: number }) {
  const paths = new Map<string, string>()
  const draw = (lane: number, path: string) => {
    const color = laneColor(lane)
    paths.set(color, (paths.get(color) ?? "") + path)
  }
  for (const lane of row.through) draw(lane, `M${laneCenter(lane)} 0V60`)
  for (const lane of row.incoming) draw(lane, `M${laneCenter(lane)} 0 C${laneCenter(lane)} 18 ${center} 12 ${center} 30`)
  for (const lane of row.outgoing) draw(lane, `M${center} 30 C${center} 48 ${laneCenter(lane)} 42 ${laneCenter(lane)} 60`)
  return Array.from(paths, ([color, path]) => <path key={color} d={path} stroke={color} />)
}

const CommitGraph = memo(function CommitGraph({ row, width, head, merge }: { row: GraphRow; width: number; head: boolean; merge: boolean }) {
  const center = laneCenter(row.column)
  const color = laneColor(row.column)
  return <svg data-git-graph aria-hidden="true" width={laneCenter(width - 1) + 10} height="60" className="shrink-0 overflow-visible" fill="none" strokeWidth="2">
    <Tracks row={row} center={center} />
    {head && <circle cx={center} cy="30" r="8" fill="var(--card)" stroke={color} strokeWidth="1.5" />}
    <circle cx={center} cy="30" r={merge || head ? 4.5 : 4} fill={merge ? "var(--card)" : color} stroke={color} />
    {head && merge && <circle cx={center} cy="30" r="1.75" fill={color} />}
  </svg>
})

function BranchLabels({ branches, head }: { branches: Branch[]; head: boolean }) {
  const names = branches.map((branch) => branch.name).join(", ")
  const visible = branches.slice(0, 2)
  return <span className="flex min-w-0 items-center gap-1 text-[10px] leading-4 font-medium" title={names}>
    {head && <span className="shrink-0 rounded-sm bg-git-head/10 px-1 text-git-head">HEAD</span>}
    {visible.map(({ name, remote }) => <span key={`${remote}:${name}`} className="flex min-w-0 items-center gap-1 rounded-sm bg-current/10 px-1">
      {remote ? <Cloud className="size-3 shrink-0" /> : <GitBranch className="size-2.5 shrink-0" />}<span className="truncate">{name}</span>
    </span>)}
    {visible.length < branches.length && <span className="shrink-0 text-muted-foreground">+{branches.length - visible.length}<span className="sr-only"> {branches.slice(2).map((branch) => branch.name).join(", ")}</span></span>}
  </span>
}

type HistoryProps = {
  repository: GitRepository
  active: boolean
  autoSelect: boolean
  selection: GitSelection | null
  onSelectionChange: (selection: GitSelection | null) => void
}

function HistoryResults({ repository, active, selection, autoSelect, onSelectionChange, scope, search }: HistoryProps & {
  scope: GitHistoryScope; search: string
}) {
  const text = useGitText()
  const dates = useGitDates()
  const [page, setPage] = useState<GitHistory & { offset: number; graph: ReturnType<typeof layoutGitGraph> | null }>({ commits: [], offset: -1, hasMore: false, graph: null })
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const loading = offset !== page.offset && !error
  const { root, branches, commit: head } = repository
  const refs = useMemo(() => {
    const result = new Map<string, Branch[]>()
    if (!active) return result
    for (const branch of branches) {
      const labels = result.get(branch.commit) ?? []
      if (branch.current) labels.unshift(branch)
      else labels.push(branch)
      result.set(branch.commit, labels)
    }
    return result
  }, [active, branches])
  const { graph } = page
  const wideGraph = graph && graph.width > 7

  useEffect(() => {
    if (!active || !root || !loading) return
    const request = new AbortController()
    void readGitHistory(root, { scope, search, skip: offset, limit: 100 }, request.signal).then((result) => {
      if (request.signal.aborted) return
      setPage((previous) => ({
        offset, hasMore: result.hasMore, commits: previous.commits.concat(result.commits),
        graph: search ? null : layoutGitGraph(result.commits, head, previous.graph),
      }))
    }, (reason: unknown) => {
      if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason))
    })
    return () => request.abort()
  }, [active, root, scope, search, offset, loading, head])

  useEffect(() => {
    if (!active || !autoSelect || loading || error) return
    if (selection?.kind === "commit" && page.commits.some((commit) => commit.id === selection.commitId)) return
    const first = page.commits[0]
    if (first || selection) onSelectionChange(first ? { kind: "commit", commitId: first.id } : null)
  }, [active, autoSelect, loading, error, page.commits, selection, onSelectionChange])

  return <GitList items={page.commits} itemKey={(commit) => commit.id} height={60} active={active} busy={loading}
    className="@container min-h-0 flex-1 overflow-auto overscroll-contain px-1.5 pb-2"
    footer={error ? <><GitNotice error>{error}</GitNotice><Button size="xs" variant="ghost" onClick={() => setError(null)}>{text.retry}</Button></>
      : loading ? <GitNotice>{text.loadingHistory}</GitNotice>
      : !page.commits.length ? <GitEmpty icon={search ? <Search /> : <History />} title={search ? text.noResults : text.noHistory} />
      : page.hasMore && <Button size="xs" variant="ghost" className="mt-2 w-full text-muted-foreground" onClick={() => setOffset(page.commits.length)}><ChevronDown />{text.loadMore}</Button>}>
    {(commit, index) => {
      const row = graph?.rows[index]
      const current = head === commit.id
      const authored = new Date(commit.authoredAt)
      const labels = refs.get(commit.id) ?? []
      const merge = commit.parents.length > 1
      const selected = selection?.kind === "commit" && selection.commitId === commit.id
      return <button type="button" aria-pressed={selected}
        style={{ minWidth: graph ? `calc(${laneCenter(graph.width) + 12}px + ${wideGraph ? "max(136px, 100cqw - 143px)" : "136px"})` : undefined }}
        onClick={(event) => {
          if (wideGraph && row) revealLane(event.currentTarget, row.column)
          onSelectionChange({ kind: "commit", commitId: commit.id })
        }}
        className={cn("flex h-[60px] w-full items-center gap-2 rounded-md px-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", selected ? "bg-git-head/10" : "hover:bg-sidebar-accent")}>
        {row && graph ? <CommitGraph row={row} width={graph.width} head={current} merge={merge} /> : <GitCommitHorizontal className="size-4 shrink-0 text-muted-foreground" />}
        <span className={cn("flex min-w-0 flex-1 flex-col justify-center gap-0.5", wideGraph && "sticky -right-1.5 h-full bg-sidebar pr-2 pl-1", wideGraph && selected && "bg-[color-mix(in_oklab,var(--git-head)_10%,var(--sidebar))]")}>
          {(current || labels.length > 0) && <span className="flex" style={{ color: row ? `color-mix(in oklab, ${laneColor(row.column)} 78%, var(--foreground))` : undefined }}><BranchLabels branches={labels} head={current} /></span>}
          <span className="flex min-w-0 items-center gap-1 font-medium">
            {merge && <GitMerge className="size-3 shrink-0 text-muted-foreground" aria-label={text.merge} />}
            <span className="truncate" title={commit.subject}>{commit.subject || commit.shortId}</span>
          </span>
          <span className="flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
            <span className="shrink-0 font-mono" title={commit.id}>{commit.shortId}</span>
            <span className="truncate" title={commit.authorName}>{commit.authorName}</span>
            <time className="ml-auto shrink-0 tabular-nums" dateTime={commit.authoredAt} title={dates.full.format(authored)}>{dates.short.format(authored)}</time>
          </span>
        </span>
      </button>
    }}
  </GitList>
}

export function GitHistoryList(props: HistoryProps) {
  const text = useGitText()
  const [scope, setScope] = useState<GitHistoryScope>("all")
  const [query, setQuery] = useState("")
  const [search, setSearch] = useState("")
  const { root, commit, branches } = props.repository
  const historyKey = useMemo(() => JSON.stringify([root, commit, scope === "all" ? branches.map((branch) => branch.commit) : null, scope, search]), [root, commit, scope, branches, search])
  useEffect(() => {
    if (!query.trim()) { setSearch(""); return }
    const timer = window.setTimeout(() => setSearch(query.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [query])

  return <>
    <div className="flex shrink-0 items-center gap-1.5 px-2.5 py-2">
      <GitSearch label={text.searchHistory} value={query} onChange={setQuery} maxLength={256} />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="xs" variant="ghost" className="h-7 gap-1 px-1.5" />}>
          {scope === "all" ? text.allBranches : text.currentBranch}<ChevronDown className="size-3 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuRadioGroup aria-label={text.scope} value={scope} onValueChange={(value) => setScope(value === "all" ? "all" : "current")}>
            <DropdownMenuRadioItem className="text-xs" value="all">{text.allBranches}</DropdownMenuRadioItem>
            <DropdownMenuRadioItem className="text-xs" value="current">{text.currentBranch}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <HistoryResults key={historyKey} {...props} scope={scope} search={search} />
  </>
}
