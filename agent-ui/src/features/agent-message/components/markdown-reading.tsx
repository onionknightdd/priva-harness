import { Check, CircleAlert, Copy, Download, Info, Lightbulb, Maximize2, OctagonAlert, TriangleAlert } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react"
import { useTranslation } from "react-i18next"
import { TableCopyDropdown, TableDownloadDropdown, type ExtraProps } from "streamdown"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { TooltipHint } from "@/components/ui/tooltip"
import { downloadBlob } from "@/features/files/preview/download-text-file"
import { writeClipboardText } from "@/lib/clipboard"
import { ImageToolPreview } from "./image-tool-preview"

export function MarkdownTable({ children, node: _node, ...props }: ComponentProps<"table"> & ExtraProps) {
  const { t } = useTranslation()
  const viewport = useRef<HTMLDivElement>(null)
  const [count, setCount] = useState(0)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    const frame = viewport.current!
    const table = frame.querySelector("table")!
    const update = () => setCount(table.scrollWidth > frame.clientWidth + 1 ? table.rows[0]?.cells.length ?? 0 : 0)
    const observer = new ResizeObserver(update)
    observer.observe(frame)
    observer.observe(table)
    return () => observer.disconnect()
  }, [children])

  const table = <table {...props} data-streamdown="table" className="w-full divide-y divide-border">{children}</table>
  return <div data-streamdown="table-wrapper" className="flex flex-col">
    <div data-export-hide="" className="flex items-center justify-end gap-0.5 text-muted-foreground">
      {count > 0 && <span className="mr-auto text-xs tabular-nums">{t("richReply.columns", { count })}</span>}
      {failed && <span role="alert" className="text-xs text-destructive">{t("common.copyFailed")}</span>}
      <TableCopyDropdown onCopy={() => setFailed(false)} onError={() => setFailed(true)} />
      <TableDownloadDropdown />
      <Dialog>
        <TooltipHint content={t("richReply.fullscreen")}>
          <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("richReply.fullscreen")} />}><Maximize2 /></DialogTrigger>
        </TooltipHint>
        <DialogContent className="flex max-h-[94dvh] flex-col gap-2 p-3 sm:max-w-[94vw]">
          <DialogTitle className="sr-only">{t("richReply.fullscreen")}</DialogTitle>
          <div data-streamdown="table-wrapper" className="flex min-h-0 flex-col gap-2">
            <div className="flex gap-1 text-muted-foreground"><TableCopyDropdown /><TableDownloadDropdown /></div>
            <div tabIndex={0} className="reading-scroll min-h-0 overflow-auto rounded-lg border">{table}</div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
    <div ref={viewport} tabIndex={count ? 0 : undefined} className="reading-scroll max-h-[min(60dvh,34rem)] overflow-auto overscroll-x-contain rounded-lg border">
      {table}
    </div>
  </div>
}

const alertIcons = { note: Info, tip: Lightbulb, important: CircleAlert, warning: TriangleAlert, caution: OctagonAlert }

export function MarkdownQuote({ node, children }: ComponentProps<"blockquote"> & ExtraProps) {
  const { t } = useTranslation()
  const kind = node?.tagName === "reply-alert" ? node.properties.kind : undefined
  const alert = typeof kind === "string" && Object.hasOwn(alertIcons, kind) ? kind as keyof typeof alertIcons : undefined
  const Icon = alert ? alertIcons[alert] : undefined
  return <blockquote data-streamdown="blockquote" data-alert={alert} className="my-4 border-l-2 pl-3 text-muted-foreground">
    {Icon && <span className="mb-1 flex items-center gap-1.5 text-sm font-medium"><Icon className="size-4" />{t("richReply." + alert)}</span>}
    {children}
  </blockquote>
}

export function MarkdownSpan({ node: _node, ...props }: ComponentProps<"span"> & ExtraProps) {
  if (props.className !== "katex-display") return <span {...props} />
  return <Formula {...props} />
}

function Formula(props: ComponentProps<"span">) {
  const { t } = useTranslation()
  const frame = useRef<HTMLSpanElement>(null)
  const [feedback, setFeedback] = useState<string>()
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(undefined), 1800)
    return () => window.clearTimeout(timer)
  }, [feedback])
  const label = feedback || t("richReply.copyMath")
  return <span className="group/math flex max-w-full items-center gap-1">
    <span ref={frame} tabIndex={0} className="reading-scroll block min-w-0 flex-1 overflow-x-auto overscroll-x-contain">
      <span {...props} />
    </span>
    <span data-export-hide="" className="shrink-0 opacity-0 transition-opacity group-focus-within/math:opacity-100 group-hover/math:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100">
      <TooltipHint content={label}>
        <Button variant="outline" size="icon-sm" aria-label={label} onClick={() => {
          const source = frame.current?.querySelector('annotation[encoding="application/x-tex"]')?.textContent
          if (!source) return setFeedback(t("common.copyFailed"))
          void writeClipboardText(source).then(() => setFeedback(t("common.copied")), () => setFeedback(t("common.copyFailed")))
        }}>{feedback === t("common.copied") ? <Check /> : <Copy />}</Button>
      </TooltipHint>
    </span>
  </span>
}

export function MarkdownImage({ src, alt, title }: ComponentProps<"img"> & ExtraProps) {
  const { t } = useTranslation()
  if (!src || typeof src !== "string") return <span>{alt || t("richReply.imageError")}</span>
  return <ReplyImage key={src} src={src} label={alt || title || t("richReply.image")} />
}

function ReplyImage({ src, label }: { src: string; label: string }) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const download = async () => {
    setPending(true)
    setFailed(false)
    try {
      const response = await fetch(src, { referrerPolicy: "no-referrer" })
      if (!response.ok) throw new Error(response.statusText)
      const blob = await response.blob()
      if (!blob.type.startsWith("image/")) throw new Error("Expected an image")
      downloadBlob("image." + blob.type.split("/")[1].split("+")[0], blob)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  const hint = t(failed ? "agentMessage.downloadFailed" : "richReply.downloadImage")
  return <span className="group/image relative inline-flex max-w-full align-middle">
    <ImageToolPreview src={src} alt={label} variant="message" />
    <span data-export-hide="" className="absolute top-1.5 right-1.5 opacity-0 transition-opacity group-hover/image:opacity-100 group-focus-within/image:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100">
      <TooltipHint content={hint}>
        <Button variant="outline" size="icon-sm" aria-label={hint} aria-busy={pending} disabled={pending} onClick={download}>
          {failed ? <TriangleAlert className="text-destructive" /> : <Download />}
        </Button>
      </TooltipHint>
    </span>
  </span>
}
