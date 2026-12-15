import { Check, Copy, Download, Ellipsis, Maximize2, RotateCcw, TriangleAlert } from "lucide-react"
import { useTheme } from "next-themes"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { CodeBlock } from "@/components/agents/code-block"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PopupsArmedContext } from "@/components/ui/popups-armed-context"
import { TooltipHint } from "@/components/ui/tooltip"
import { writeClipboardText } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import { MermaidEdgeResize } from "./mermaid-edge-resize"
import { diagramHeading, renderDiagram, saveDiagram, type Diagram, type DiagramFormat } from "./mermaid-render"
import { MermaidSourceFallback } from "./mermaid-render-boundary"
import { MermaidZoom } from "./mermaid-zoom"

let nextDiagramId = 0

type RenderResult = { code: string; dark: boolean; diagram?: Diagram; error?: string; loadFailed?: boolean }

function useDiagram(code: string, incomplete: boolean) {
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === "dark" || (!resolvedTheme && typeof document !== "undefined" && document.documentElement.classList.contains("dark"))
  const [result, setResult] = useState<RenderResult>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (incomplete) return
    let active = true
    const id = "reply-diagram-" + ++nextDiagramId
    void renderDiagram(id, code, dark).then(
      diagram => { if (active) setResult({ code, dark, diagram }) },
      reason => {
        if (!active) return
        const error = reason instanceof Error ? reason.message : String(reason)
        const loadFailed = /dynamically imported|load (?:module|script)|importing a module|chunkloaderror/i.test(error)
        setResult({ code, dark, error, loadFailed })
      },
    )
    return () => { active = false }
  }, [code, dark, incomplete, attempt])

  const current = !incomplete && result?.code === code && result.dark === dark
  return {
    diagram: result?.diagram,
    error: current ? result?.error : undefined,
    loadFailed: current && result?.loadFailed,
    pending: !current,
    retry() { setResult(undefined); setAttempt(value => value + 1) },
  }
}

function DiagramViewSwitch({ source, onChange }: { source: boolean; onChange: (value: boolean) => void }) {
  const { t } = useTranslation()
  return <div role="group" aria-label={t("richReply.view")} className="flex rounded-lg bg-muted p-0.5">
    {[false, true].map(value => (
      <Button key={String(value)} variant="ghost" size="xs" aria-pressed={source === value}
        className="px-2 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs pointer-coarse:h-9"
        onClick={() => onChange(value)}>
        {value ? t("richReply.source") : t("richReply.diagram")}
      </Button>
    ))}
  </div>
}

export function MermaidBlock({ code, incomplete }: { code: string; incomplete: boolean }) {
  const { t } = useTranslation()
  const { diagram, pending, error, loadFailed, retry } = useDiagram(code, incomplete)
  const [source, setSource] = useState(false)
  const [viewerSource, setViewerSource] = useState(false)
  const [feedback, setFeedback] = useState<string>()
  const { title, kind } = diagramHeading(code)
  const heading = title || (kind ? t("richReply." + kind) : "Mermaid")
  const copyLabel = t("richReply.copySource")
  const enlarge = t("richReply.expandDiagram")

  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(undefined), 2200)
    return () => window.clearTimeout(timer)
  }, [feedback])

  const copy = () => void writeClipboardText(code).then(
    () => setFeedback(t("common.copied")), () => setFeedback(t("common.copyFailed")),
  )
  const download = (format: DiagramFormat) => void saveDiagram(format, code, diagram)
    .catch(() => setFeedback(t("agentMessage.downloadFailed")))

  if (loadFailed) return <MermaidSourceFallback code={code} retry={retry} />

  const downloads = (["SVG", "PNG", "MMD"] as const).map(format => (
    <DropdownMenuItem key={format} disabled={format !== "MMD" && (!diagram || pending)} onClick={() => download(format)}>
      <Download />{t("richReply.download", { format })}
    </DropdownMenuItem>
  ))
  const more = <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" className="pointer-coarse:size-10"
    aria-label={t("common.more")} />}><Ellipsis /></DropdownMenuTrigger>
  const notice = feedback && <span role="status" data-export-hide="" className="absolute top-12 right-2 z-10 rounded-md bg-popover px-2 py-1 text-xs shadow-sm">{feedback}</span>
  const sourceView = <CodeBlock code={code} language="mermaid" copyable={false} showHeader={false}
    status={incomplete ? "streaming" : "complete"} maxHeight="none" className="rounded-none border-none" />

  return <MermaidEdgeResize>
    {(reset, resized) => (
      <section data-streamdown="mermaid-block" aria-label={heading}
        className="flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-border/75 bg-background">
        <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-border/60 px-2 py-1">
          <span className="min-w-0 flex-1 truncate pl-1.5 text-[13px] font-medium" title={heading}>{heading}</span>
          <PopupsArmedContext.Provider value>
            <div data-export-hide="" className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
              <div className="diagram-wide mr-2">
                <DiagramViewSwitch source={source} onChange={setSource} />
              </div>
              <TooltipHint content={feedback || copyLabel}>
                <Button size="icon-sm" variant="ghost" className="diagram-wide pointer-coarse:size-10"
                  aria-label={feedback || copyLabel} onClick={copy}>
                  {feedback === t("common.copied") ? <Check /> : <Copy />}
                </Button>
              </TooltipHint>
              <Dialog onOpenChange={open => { if (open) setViewerSource(source) }}>
                <TooltipHint content={enlarge}>
                  <DialogTrigger render={<Button size="icon-sm" variant="ghost" className="pointer-coarse:size-10"
                    disabled={!diagram} aria-label={enlarge} />}><Maximize2 /></DialogTrigger>
                </TooltipHint>
                <DialogContent className="flex h-[94dvh] w-[96vw] max-w-[96vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-[96vw]">
                  <div className="flex items-center gap-2 border-b py-2 pr-12 pl-4">
                    <DialogTitle className="min-w-0 flex-1 truncate text-sm">{heading}</DialogTitle>
                    <DiagramViewSwitch source={viewerSource} onChange={setViewerSource} />
                    <DropdownMenu>
                      {more}
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={copy}><Copy />{copyLabel}</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {downloads}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  {notice}
                  {viewerSource && <div className="min-h-0 flex-1 overflow-auto">{sourceView}</div>}
                  {diagram && <div className={cn("flex min-h-0 flex-1 flex-col", viewerSource && "hidden")}>
                    <MermaidZoom title={heading} diagram={diagram} />
                  </div>}
                </DialogContent>
              </Dialog>
              <DropdownMenu>
                {more}
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setSource(!source)}>
                    {source ? t("richReply.diagram") : t("richReply.source")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={copy}><Copy />{copyLabel}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {downloads}
                  {resized && <DropdownMenuItem onClick={reset}><RotateCcw />{t("richReply.autoSize")}</DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </PopupsArmedContext.Provider>
        </div>
        {notice}
        {source && <div data-export-hide={diagram ? "" : undefined} className="min-h-0 max-h-[28rem] overflow-auto">{sourceView}</div>}
        <div data-streamdown="mermaid" aria-busy={pending} aria-label={heading}
          className={cn("reading-scroll min-h-0 flex-auto overflow-auto overscroll-x-contain p-3", source && "hidden")}>
          {diagram ? <img alt={heading} src={diagram.src} width={diagram.width} height={diagram.height}
            className="mx-auto max-w-none motion-safe:transition-opacity motion-safe:duration-150 starting:opacity-0" draggable={false} /> :
            error ? <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2"><TriangleAlert className="size-4 shrink-0 text-amber-600" />{t("richReply.invalid")}</div>
              <Button variant="outline" size="sm" onClick={() => setSource(true)}>{t("richReply.source")}</Button>
              <Button variant="ghost" size="sm" onClick={copy}>{copyLabel}</Button>
              <details className="text-muted-foreground">
                <summary className="cursor-pointer">{t("richReply.details")}</summary>
                <pre className="mt-2 text-xs whitespace-pre-wrap">{error}</pre>
              </details>
            </div> :
            <div role="status" className="grid min-h-24 place-items-center text-sm text-muted-foreground">{t("richReply.drawing")}</div>}
        </div>
      </section>
    )}
  </MermaidEdgeResize>
}
