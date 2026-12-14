import { useEffect, useId, useMemo, useRef, useState } from "react"
import { ArrowDown, ArrowLeft, ArrowUp, Check, FileCode2, FileDiff, GitBranch, GitFork, History, LoaderCircle, Minus, MoveRight, Plus, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FileTypeIcon } from "@/features/file-browser/components/file-type-icon"
import { readGitCommit, readGitDiff, type GitCommitDetails, type GitDiff } from "@/lib/api/git-repository"
import { cn } from "@/lib/utils"
import { GitBranchMenu } from "./git-branch-menu"
import { GitChanges } from "./git-changes"
import { GitCommitSummary } from "./git-commit-summary"
import { fileName, groupGitChanges, type GitChangeGroups } from "./git-data"
import { GitDiffContent } from "./git-diff-content"
import { parseGitDiff } from "./git-diff-lines"
import { GitHistoryList } from "./git-history"
import { GitEmpty, GitIconButton, GitModeTabs, GitNotice, GitStats } from "./git-ui-primitives"
import { useGitText } from "./git-ui-text"
import { GitUpstreamMenu } from "./git-upstream-menu"
import type { GitRepositoryController } from "./use-git-repository"

export type GitTab = "changes" | "history"
export type GitChangeArea = keyof GitChangeGroups
export type GitSelection = { kind: "change"; path: string; area: GitChangeArea } | { kind: "commit"; commitId: string; path?: string }

function errorText(error: unknown) { return error instanceof Error ? error.message : String(error) }

export function GitRepositoryHeader({ controller }: { controller: GitRepositoryController }) {
  const text = useGitText()
  const { repository, loading, busy, refresh } = controller
  if (!repository?.root) return null
  const { root, upstream, ahead, behind } = repository
  return <header data-git-repository-header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-card px-3 py-2 text-xs">
    <div className="flex min-w-0 max-w-[70%] items-center gap-2 @min-[560px]/git:max-w-[28%] @min-[560px]/git:border-r @min-[560px]/git:pr-3" title={root}>
      <GitFork className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate text-sm font-semibold">{fileName(root)}</span>
    </div>
    <div className="order-last -mx-1.5 flex min-w-0 basis-full items-center gap-1 @min-[560px]/git:order-none @min-[560px]/git:mx-0 @min-[560px]/git:flex-1">
      <GitBranchMenu key={root} controller={controller} />
      <MoveRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground/70" />
      <GitUpstreamMenu key={`${root}:${repository.branch}`} controller={controller} />
      {upstream && (ahead > 0 || behind > 0) && <span className="flex shrink-0 items-center gap-1.5 rounded-md bg-muted px-1.5 py-1 text-[11px] leading-none font-medium text-muted-foreground tabular-nums">
        {ahead > 0 && <span className="flex items-center" title={`${text.ahead}: ${ahead}`}><ArrowUp className="size-3" aria-label={text.ahead} />{ahead}</span>}
        {behind > 0 && <span className="flex items-center" title={`${text.behind}: ${behind}`}><ArrowDown className="size-3" aria-label={text.behind} />{behind}</span>}
      </span>}
    </div>
    <GitIconButton label={text.refresh} className="ml-auto size-7 text-muted-foreground" disabled={Boolean(busy) || loading} busy={loading} onClick={refresh}><RefreshCw /></GitIconButton>
  </header>
}

export function GitTreePane({ controller, selection, onSelectionChange, tab, onTabChange, active, autoSelect }: {
  controller: GitRepositoryController; selection: GitSelection | null; onSelectionChange: (selection: GitSelection | null) => void
  tab: GitTab; onTabChange: (tab: GitTab) => void; active: boolean; autoSelect: boolean
}) {
  const text = useGitText()
  const { repository, loading, error, refresh } = controller
  const panelId = useId()
  if (!repository?.root) return <div className="flex flex-1 flex-col items-center justify-center">
    {loading ? <GitNotice>{text.loading}</GitNotice> : error ? <><GitNotice error>{error}</GitNotice><Button variant="ghost" size="xs" onClick={refresh}>{text.retry}</Button></> : <GitEmpty icon={<GitBranch />} title={text.notRepository}>{text.chooseRepository}</GitEmpty>}
  </div>
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col text-xs" aria-busy={Boolean(controller.busy)}>
    <GitModeTabs size="nav" className="shrink-0 border-b px-3" value={tab} onChange={(next) => onTabChange(next === "history" ? "history" : "changes")} label="Git" items={[
      { value: "changes", label: text.changes, icon: <FileDiff aria-hidden="true" className="size-3.5" />, count: repository.changes.length, controls: `${panelId}-changes` },
      { value: "history", label: text.history, icon: <History aria-hidden="true" className="size-3.5" />, controls: `${panelId}-history` },
    ]} />
    {repository.operation && <div className="max-h-24 shrink-0 overflow-auto border-b bg-status-warning/10"><GitNotice>{repository.operation === "merge" ? text.mergeProgress : `${repository.operation} · ${text.operationBlocked}`}</GitNotice></div>}
    <div data-git-tab="changes" id={`${panelId}-changes`} role="tabpanel" aria-label={text.changes} className={cn("min-h-0 flex-1 flex-col", tab === "changes" ? "flex" : "hidden")}>
      <GitChanges active={active && tab === "changes"} changes={repository.changes} controller={controller} selection={selection} onSelectionChange={onSelectionChange} autoSelect={active && autoSelect && tab === "changes"} />
    </div>
    <div data-git-tab="history" id={`${panelId}-history`} role="tabpanel" aria-label={text.history} className={cn("min-h-0 flex-1 flex-col", tab === "history" ? "flex" : "hidden")}>
      <GitHistoryList repository={repository} selection={selection} onSelectionChange={onSelectionChange} autoSelect={autoSelect} active={active && tab === "history"} />
    </div>
  </div>
}

type ReadState<T> = { key: string; data: T | null; loading: boolean; error: string | null }

export function GitPreviewPane({ controller, tab, selection, onSelectionChange, onBack, onOpenFile, active }: {
  controller: GitRepositoryController; tab: GitTab; selection: GitSelection | null; onSelectionChange: (selection: GitSelection) => void; onBack?: () => void; onOpenFile: (path: string) => void; active: boolean
}) {
  const t = useGitText()
  const { repository, busy, perform } = controller
  const root = repository?.root
  const commitId = selection?.kind === "commit" ? selection.commitId : null
  const commitKey = `${root ?? ""}\0${commitId ?? ""}`
  const [commitState, setCommitState] = useState<ReadState<GitCommitDetails>>({ key: "", data: null, loading: false, error: null })
  const [diffState, setDiffState] = useState<ReadState<GitDiff>>({ key: "", data: null, loading: false, error: null })
  const [retry, setRetry] = useState(0)
  const [mode, setMode] = useState("diff")
  const [split, setSplit] = useState(false)
  const [wide, setWide] = useState(false)
  const paneRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const pane = paneRef.current
    if (!pane) return
    const observer = new ResizeObserver(() => {
      if (pane.clientWidth) setWide(pane.clientWidth >= 760)
    })
    observer.observe(pane)
    setWide(pane.clientWidth >= 760)
    return () => observer.disconnect()
  }, [])
  const commitDetails = commitState.key === commitKey ? commitState.data : null
  useEffect(() => {
    if (!active || !root || !commitId || commitDetails) return
    const abort = new AbortController()
    setCommitState((current) => ({ key: commitKey, data: current.key === commitKey ? current.data : null, loading: true, error: null }))
    void readGitCommit(root, commitId, abort.signal).then((data) => { if (!abort.signal.aborted) setCommitState({ key: commitKey, data, loading: false, error: null }) }, (error: unknown) => { if (!abort.signal.aborted) setCommitState({ key: commitKey, data: null, loading: false, error: errorText(error) }) })
    return () => abort.abort()
  }, [active, root, commitId, commitKey, commitDetails, retry])
  const path = selection?.kind === "change" ? selection.path : commitDetails ? selection?.path ?? commitDetails.files[0]?.path : undefined
  const area = selection?.kind === "change" ? selection.area === "conflicted" ? "unstaged" : selection.area : "commit"
  const diffKey = `${root ?? ""}\0${commitId ?? ""}\0${area}\0${path ?? ""}`
  const change = useMemo(() => commitId ? undefined : repository?.changes.find((item) => item.path === path), [commitId, path, repository])
  const noRemainingChanges = selection?.kind === "change" && !change
  const currentGroups = useMemo(() => groupGitChanges(change ? [change] : []), [change])
  const canStage = selection?.kind === "change" && currentGroups[selection.area].length > 0
  const diffAvailable = selection?.kind === "commit" || canStage
  const workingSnapshot = commitId ? null : repository?.changes
  useEffect(() => {
    if (!active || !root || selection?.kind !== "change" || !change || currentGroups[selection.area].length) return
    const nextArea = (["conflicted", "staged", "unstaged", "untracked"] as const).find((candidate) => currentGroups[candidate].length)
    if (nextArea) onSelectionChange({ ...selection, area: nextArea })
  }, [active, root, selection, change, currentGroups, onSelectionChange])
  const cachedCommitDiff = Boolean(commitId && diffState.key === diffKey && diffState.data)
  useEffect(() => {
    if (!active || !root || !path || !diffAvailable || cachedCommitDiff) return
    const abort = new AbortController()
    setDiffState((current) => ({ key: diffKey, data: current.key === diffKey ? current.data : null, loading: true, error: null }))
    void readGitDiff(root, { path, area, ...(commitId ? { commit: commitId } : {}) }, abort.signal).then((data) => { if (!abort.signal.aborted) setDiffState({ key: diffKey, data, loading: false, error: null }) }, (error: unknown) => { if (!abort.signal.aborted) setDiffState({ key: diffKey, data: null, loading: false, error: errorText(error) }) })
    return () => abort.abort()
  }, [active, root, path, area, commitId, diffKey, workingSnapshot, retry, diffAvailable, cachedCommitDiff])
  const diff = !noRemainingChanges && diffState.key === diffKey ? diffState.data : null
  const error = commitId && commitState.key === commitKey && commitState.error || !noRemainingChanges && diffState.key === diffKey && diffState.error || null
  const conflicted = selection?.kind === "change" && selection.area === "conflicted"
  const unstage = selection?.kind === "change" && selection.area === "staged"

  const lines = useMemo(() => parseGitDiff(diff?.patch ?? ""), [diff?.patch])
  const stats = useMemo(() => {
    let additions = 0
    let deletions = 0
    for (const line of lines) {
      if (line.kind === "added") additions++
      if (line.kind === "removed") deletions++
    }
    return additions || deletions ? { additions, deletions } : null
  }, [lines])
  const back = onBack && <GitIconButton label={t.back} onClick={onBack}><ArrowLeft /></GitIconButton>
  const stageLabel = unstage ? t.unstage : t.stage
  const clean = tab === "changes" && !repository?.changes.length
  const previous = diff?.oldPath ?? (selection?.kind === "change" ? change?.originalPath : null)

  return <div ref={paneRef} className="@container/preview flex min-h-0 min-w-0 flex-1 flex-col bg-background text-xs">
    {!selection || !root ? <div className="flex flex-1 items-center justify-center">
      {root && (clean ? <GitEmpty icon={<Check className="text-status-success" />} title={t.clean} />
        : <GitEmpty icon={tab === "changes" ? <FileDiff /> : <History />} title={tab === "changes" ? t.selectChange : t.selectCommit} />)}
    </div> : <>
      {commitId && onBack && <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5">{back}<span className="font-medium">{t.history}</span></div>}
      {commitId && !commitDetails && !error && <GitNotice>{t.loading}</GitNotice>}
      {commitDetails && <GitCommitSummary key={commitDetails.commit.id} details={commitDetails} path={path}
        onSelect={(nextPath) => onSelectionChange({ kind: "commit", commitId: commitDetails.commit.id, path: nextPath })} />}
      {path && <div className="shrink-0 border-b px-3">
        <div className="flex h-10 min-w-0 items-center gap-2">
          {!commitId && back}
          <FileTypeIcon name={fileName(path)} path={path} />
          <div className="flex min-w-0 flex-1 items-center text-[13px]" title={previous ? `${previous} → ${path}` : path}>
            {previous && <span className="mr-1 max-w-[35%] truncate text-muted-foreground">{previous} →</span>}
            {path.includes("/") && <span className="mr-1 max-w-[50%] truncate text-muted-foreground" dir="rtl"><bdi>{path.slice(0, path.lastIndexOf("/") + 1)}</bdi></span>}
            <span className="min-w-0 truncate font-medium">{fileName(path)}</span>
          </div>
          {diff && diffState.loading && <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" aria-label={t.loading} />}
          {diff && stats && !diff.truncated && !diff.binary && <GitStats {...stats} />}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 pb-2">
          <GitModeTabs value={mode} onChange={setMode} label={t.diff} items={[{ value: "diff", label: t.diff }, { value: "source", label: t.source }]} />
          {wide && mode === "diff" && <GitModeTabs value={split ? "split" : "inline"} onChange={(next) => setSplit(next === "split")} label={t.split} items={[{ value: "inline", label: t.inline }, { value: "split", label: t.split }]} />}
          <div className="ml-auto flex items-center gap-1.5">
            <Button size="xs" variant="ghost" className="h-7 text-muted-foreground" title={t.openFile} onClick={() => onOpenFile(`${root.replace(/\/$/, "")}/${path}`)}>
              <FileCode2 className="size-3.5" /><span className="@max-[420px]/preview:sr-only">{t.openFile}</span>
            </Button>
            {selection.kind === "change" && <Button size="xs" variant={unstage ? "outline" : "default"} className="h-7" title={stageLabel} disabled={Boolean(busy) || !canStage}
              onClick={() => void perform({ action: unstage ? "unstage" : "stage", paths: [path] })}>
              {unstage ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}<span className="@max-[290px]/preview:sr-only">{stageLabel}</span>
            </Button>}
          </div>
        </div>
      </div>}
      {conflicted && <div className="shrink-0 border-b bg-status-warning/5"><GitNotice>{t.conflictDescription}</GitNotice></div>}
      {noRemainingChanges ? <GitEmpty icon={<Check />} title={t.noRemainingChanges} /> : error ? <div className="p-2"><GitNotice error>{error}</GitNotice><Button variant="ghost" size="xs" onClick={() => setRetry((value) => value + 1)}>{t.retry}</Button></div>
        : path && !diff ? <GitNotice>{t.loading}</GitNotice> : diff ? <GitDiffContent key={diffKey} active={active} diff={diff} lines={lines} source={mode === "source"} split={split && wide} /> : null}
    </>}
  </div>
}
