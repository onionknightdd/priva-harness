import { useEffect, useId, useMemo, useState } from "react"
import { Check, ChevronRight, Copy, GitCommitHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FileTypeIcon } from "@/features/file-browser/components/file-type-icon"
import type { GitCommitDetails } from "@/lib/api/git-repository"
import { writeClipboardText } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import { fileName } from "./git-data"
import { GitList } from "./git-list"
import { gitStatusClass } from "./git-status-style"
import { GitIconButton, GitNotice, GitStats } from "./git-ui-primitives"
import { useGitDates, useGitText } from "./git-ui-text"

export function GitCommitSummary({ details, path, onSelect }: {
  details: GitCommitDetails; path?: string; onSelect: (path: string) => void
}) {
  const text = useGitText()
  const dates = useGitDates()
  const filesId = useId()
  const [expanded, setExpanded] = useState(true)
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle")
  const { commit, files } = details
  const totals = useMemo(() => files.reduce((sum, file) => ({
    additions: sum.additions + (file.additions ?? 0), deletions: sum.deletions + (file.deletions ?? 0),
  }), { additions: 0, deletions: 0 }), [files])
  useEffect(() => {
    if (copyState === "idle") return
    const timer = window.setTimeout(() => setCopyState("idle"), 2000)
    return () => window.clearTimeout(timer)
  }, [copyState])

  return <div className="max-h-[40%] shrink-0 overflow-y-auto overscroll-contain border-b bg-card px-3 py-2">
    <div className="flex items-center gap-2">
      <GitCommitHorizontal aria-hidden="true" className="size-4 shrink-0 text-git-head" />
      <h3 className="min-w-0 flex-1 text-sm leading-5 font-semibold wrap-anywhere">{commit.subject || commit.shortId}</h3>
      <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
        <span title={commit.id} className="font-mono text-[11px]">{commit.shortId}</span>
        <GitIconButton label={copyState === "copied" ? text.copied : text.copyCommit} onClick={() => void writeClipboardText(commit.id).then(() => setCopyState("copied"), () => setCopyState("error"))}>
          {copyState === "copied" ? <Check className="text-status-success" /> : <Copy />}
        </GitIconButton>
      </span>
    </div>
    {copyState === "error" && <GitNotice error>{text.copyError}</GitNotice>}
    <p className="mt-0.5 flex flex-wrap gap-x-2 pl-6 text-[11px] text-muted-foreground">
      <span className="truncate">{commit.authorName}</span><time dateTime={commit.authoredAt}>{dates.full.format(new Date(commit.authoredAt))}</time>
    </p>
    {commit.body && <p className="mt-2 pl-6 leading-relaxed wrap-anywhere whitespace-pre-wrap text-muted-foreground">{commit.body}</p>}
    {files.length ? <>
      <Button size="xs" variant="ghost" className="mt-2 h-7 w-full justify-start gap-2 px-1 aria-expanded:bg-transparent aria-expanded:hover:bg-muted" aria-expanded={expanded} aria-controls={filesId} onClick={() => setExpanded(!expanded)}>
        <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none", expanded && "rotate-90")} />
        {text.changedFiles}<span className="mr-auto text-muted-foreground tabular-nums">{files.length}</span>
        {files.some((file) => file.additions !== null) && <GitStats {...totals} />}
      </Button>
      <div hidden={!expanded} id={filesId}>
        {expanded && <GitList items={files} itemKey={(file) => file.path} height={26} className="max-h-40 overflow-y-auto">
          {(file) => <button type="button" onClick={() => onSelect(file.path)} aria-pressed={path === file.path}
            title={file.originalPath ? `${file.originalPath} → ${file.path}` : file.path}
            className={cn("flex h-[26px] w-full items-center gap-2 rounded-md pr-1 pl-6 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", path === file.path ? "bg-git-head/10" : "hover:bg-muted")}>
            <FileTypeIcon name={fileName(file.path)} path={file.path} />
            <span className="min-w-0 flex-1 truncate">{file.path}</span>
            <span className={cn("w-4 text-center font-mono font-medium brightness-75 dark:brightness-100", gitStatusClass(file.status))}>{file.status}</span>
            <span className="flex min-w-16 justify-end"><GitStats additions={file.additions} deletions={file.deletions} /></span>
          </button>}
        </GitList>}
      </div>
    </> : <GitNotice>{text.noCommitFiles}</GitNotice>}
  </div>
}
