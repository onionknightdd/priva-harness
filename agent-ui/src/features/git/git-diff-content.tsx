import { useMemo, useRef } from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { FileCode2, FileWarning } from "lucide-react"
import type { ThemedToken } from "shiki"
import { SourcePreview, SourceTokens } from "@/features/files/preview/source-preview"
import { useSourceHighlight } from "@/features/files/preview/use-source-highlight"
import type { GitDiff } from "@/lib/api/git-repository"
import { cn } from "@/lib/utils"
import { splitGitDiff, visibleDiffLines, type GitDiffLine } from "./git-diff-lines"
import { GitEmpty, GitNotice } from "./git-ui-primitives"
import { useGitText } from "./git-ui-text"

function useDiffTokens(content: string | null, path: string) {
  const code = content && content.length <= 32 * 1024 ? content : ""
  const { currentHighlight } = useSourceHighlight(code, path, Boolean(code))
  return (number: number | undefined, text: string) => {
    const tokens = number ? currentHighlight?.tokens[number - 1] : undefined
    return tokens?.map((token) => token.content).join("") === text ? tokens : undefined
  }
}

function DiffHeading({ line }: { line: GitDiffLine }) {
  return <span className={cn("block px-3 py-1 font-mono text-[11px] leading-5 wrap-anywhere whitespace-pre-wrap", line.kind === "hunk" ? "bg-git-head/[0.06] text-git-head" : "bg-muted/50 text-muted-foreground")}>{line.text}</span>
}

function DiffLine({ line, side, tokens, digits }: {
  line: GitDiffLine; side?: "left" | "right"; tokens?: ThemedToken[]; digits: number
}) {
  const added = line.kind === "added"
  const removed = line.kind === "removed"
  const gutter = { width: `${digits + 1.75}ch` }
  return <span className={cn("flex min-h-[22px]", added && "bg-status-success/10", removed && "bg-status-error/10")}>
    <span aria-hidden="true" className={cn("flex shrink-0 border-r border-border/60 text-right text-[11px] text-muted-foreground tabular-nums select-none", added ? "bg-status-success/10" : removed ? "bg-status-error/10" : "bg-muted/30")}>
      {side !== "right" && <span className="pr-2" style={gutter}>{line.oldLine}</span>}
      {side !== "left" && <span className="pr-2" style={gutter}>{line.newLine}</span>}
    </span>
    <span className={cn("w-5 shrink-0 text-center font-semibold select-none", added && "text-status-success", removed && "text-status-error")}>{added ? "+" : removed ? "−" : " "}</span>
    <span className="min-w-0 pr-3 wrap-anywhere whitespace-pre-wrap">{tokens ? <SourceTokens tokens={tokens} /> : line.text}</span>
  </span>
}

const chunkSize = 24

function Patch({ diff, lines, split, active }: { diff: GitDiff; lines: GitDiffLine[]; split: boolean; active: boolean }) {
  const content = useRef<HTMLDivElement>(null)
  const visible = useMemo(() => visibleDiffLines(lines), [lines])
  const rows = useMemo(() => split ? splitGitDiff(visible) : [], [split, visible])
  const left = useDiffTokens(diff.oldContent, diff.oldPath ?? diff.path)
  const right = useDiffTokens(diff.newContent, diff.path)
  const digits = useMemo(() => Math.max(2, String(lines.reduce((max, line) => Math.max(max, line.oldLine ?? 0, line.newLine ?? 0), 0)).length), [lines])
  const count = split ? rows.length : visible.length
  const virtual = count > 144
  const chunks = useVirtualizer({
    useCachedMeasurements: !active,
    enabled: virtual, getScrollElement: () => content.current?.parentElement ?? null,
    count: Math.ceil(count / chunkSize), overscan: 2,
    estimateSize: (index) => 22 * Math.min(chunkSize, count - index * chunkSize),
  })
  const items = !virtual ? [{ index: 0, start: 0, end: 0 }] : active ? chunks.getVirtualItems() : []
  const before = items[0]?.start ?? 0
  const after = virtual ? chunks.getTotalSize() - (items.at(-1)?.end ?? 0) : 0
  const measure = virtual ? chunks.measureElement : undefined
  function chunkRows<Item>(data: Item[], index: number) {
    return virtual ? data.slice(index * chunkSize, (index + 1) * chunkSize) : data
  }
  return <div ref={content} className="font-code text-code leading-[22px] [tab-size:4]">
    {split ? <table className="w-full table-fixed border-collapse font-code text-code">
      <thead className="sticky top-0 z-10 bg-background"><tr className="border-b text-left text-[11px] text-muted-foreground">
        <th className="border-r bg-muted/40 px-3 py-1 font-normal">{diff.oldLabel}</th><th className="bg-muted/40 px-3 py-1 font-normal">{diff.newLabel}</th>
      </tr></thead>
      {before > 0 && <tbody aria-hidden="true"><tr style={{ height: before }} /></tbody>}
      {items.map(({ index: chunk }) => <tbody key={chunk} ref={measure} data-index={chunk}>
        {chunkRows(rows, chunk).map((row, index) => row.heading
          ? <tr key={index}><td colSpan={2} className="p-0"><DiffHeading line={row.heading} /></td></tr>
          : <tr key={index}>
              <td className={cn("border-r p-0 align-top", !row.left && "bg-muted/50")}>
                {row.left && <DiffLine line={row.left} tokens={left(row.left.oldLine, row.left.text)} side="left" digits={digits} />}
              </td>
              <td className={cn("p-0 align-top", !row.right && "bg-muted/50")}>
                {row.right && <DiffLine line={row.right} tokens={right(row.right.newLine, row.right.text)} side="right" digits={digits} />}
              </td>
            </tr>)}
      </tbody>)}
      {after > 0 && <tbody aria-hidden="true"><tr style={{ height: after }} /></tbody>}
    </table> : <pre className="m-0 w-full font-code" style={{ paddingTop: before, paddingBottom: after }}>
      {items.map(({ index: chunk }) => <code key={chunk} ref={measure} data-index={chunk} className="block font-code">
        {chunkRows(visible, chunk).map((line, index) => line.kind === "meta" || line.kind === "hunk" ? <DiffHeading key={index} line={line} />
          : <DiffLine key={index} line={line} digits={digits} tokens={line.kind === "removed" ? left(line.oldLine, line.text) : right(line.newLine, line.text)} />)}
      </code>)}
    </pre>}
  </div>
}

export function GitDiffContent({ diff: data, lines, source, split, active }: { diff: GitDiff; lines: GitDiffLine[]; source: boolean; split: boolean; active: boolean }) {
  const text = useGitText()
  const revisions: Record<string, string> = { Index: text.index, "Working tree": text.workingTree, "Empty tree": text.emptyTree, Untracked: text.untracked }
  const diff = { ...data, oldLabel: revisions[data.oldLabel] ?? data.oldLabel, newLabel: revisions[data.newLabel] ?? data.newLabel }
  const sourceContent = diff.newContent ?? diff.oldContent
  return <>
    {diff.truncated && <div className="shrink-0 border-b bg-status-warning/5"><GitNotice>{text.truncated}</GitNotice></div>}
    {(source || !split || diff.binary || !diff.patch) && <div className="shrink-0 border-b bg-muted/30 px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
      {source ? diff.newContent === null ? diff.oldLabel : diff.newLabel : `${diff.oldLabel} → ${diff.newLabel}`}
    </div>}
    <div className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain [overflow-anchor:none] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" tabIndex={0} role="region" aria-label={`${source ? text.source : text.diff}: ${diff.path}`}>
      {diff.binary ? <GitEmpty icon={<FileWarning />} title={text.binary}>{text.binaryDescription}</GitEmpty> : source ? <>
        {diff.newContent === null && diff.oldContent !== null && <GitNotice>{text.sourceDeleted}</GitNotice>}
        {sourceContent ? <SourcePreview content={sourceContent} fileName={diff.path} /> : <GitEmpty icon={<FileCode2 />} title={text.emptySource} />}
      </> : !diff.patch ? <GitEmpty icon={<FileCode2 />} title={text.emptyDiff} /> : <Patch key={String(split)} active={active} diff={diff} lines={lines} split={split} />}
    </div>
  </>
}
