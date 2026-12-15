import * as React from "react"
import { Dialog } from "@base-ui/react/dialog"
import { useVirtualizer } from "@tanstack/react-virtual"
import { XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { PreviewRail } from "@/components/motion/preview-rail"
import { Button } from "@/components/ui/button"
import { popupMotion, sheetMotion } from "@/lib/popup-motion"
import { cn } from "@/lib/utils"

import type { PdfReader } from "./pdf-reader"

function Thumbnail({ thumbnails, index }: Pick<PdfReader, "thumbnails"> & { index: number }) {
  const { t } = useTranslation()
  const [url, setUrl] = React.useState<string | null>(null)
  React.useEffect(() => {
    let disposed = false
    let source: string | undefined
    // EmbedPDF caches tasks per document. Only the object URL belongs to this row.
    thumbnails.renderThumb(index, Math.min(window.devicePixelRatio, 2)).wait(
      (blob) => {
        if (disposed) return
        source = URL.createObjectURL(blob)
        setUrl(source)
      },
      () => { if (!disposed) setUrl("") }
    )
    return () => {
      disposed = true
      if (source) URL.revokeObjectURL(source)
    }
  }, [index, thumbnails])

  if (url === "") return <span className="text-xs text-muted-foreground">{t("filePreview.pdf.thumbnailFailed")}</span>
  return url
    ? <img alt="" src={url} draggable={false} className="max-h-full max-w-full rounded-[2px] shadow-sm ring-1 ring-foreground/10" />
    : <span className="aspect-[3/4] h-full rounded-sm bg-muted" />
}

function PageList({ reader, target, horizontal, onSelect }: {
  reader: PdfReader
  target: number
  horizontal: boolean
  onSelect: (page: number) => void
}) {
  const { t } = useTranslation()
  const viewport = React.useRef<HTMLDivElement>(null)
  const count = reader.scroll.getTotalPages()
  const size = horizontal ? 92 : 132
  const list = useVirtualizer({
    count, horizontal, getScrollElement: () => viewport.current,
    estimateSize: () => size, overscan: 2,
    initialOffset: Math.max(0, (target - 2) * size),
  })
  React.useLayoutEffect(() => {
    list.scrollToIndex(target - 1, { align: "center" })
  }, [list, target, horizontal])

  return (
    <div ref={viewport} data-pdf-pages="" className={cn("min-h-0 overscroll-contain",
      horizontal ? "h-32 overflow-x-auto overflow-y-hidden" : "flex-1 overflow-x-hidden overflow-y-auto")}
      onKeyDown={(event) => {
        const index = Number((event.target as HTMLElement).dataset.index)
        const next = event.key === "Home" ? 0 : event.key === "End" ? count - 1
          : event.key === (horizontal ? "ArrowRight" : "ArrowDown") ? index + 1
          : event.key === (horizontal ? "ArrowLeft" : "ArrowUp") ? index - 1 : null
        if (next === null || !(next >= 0 && next < count)) return
        event.preventDefault()
        list.scrollToIndex(next, { align: "auto" })
        requestAnimationFrame(() => viewport.current?.querySelector<HTMLButtonElement>(`[data-index="${next}"]`)?.focus())
      }}>
      <div className="relative" style={horizontal ? { width: list.getTotalSize(), height: "100%" } : { height: list.getTotalSize() }}>
        {list.getVirtualItems().map(({ index, key, start }) => (
          <button type="button" key={key} data-index={index}
            aria-label={t("filePreview.pdf.goToPage", { page: index + 1 })}
            aria-current={index + 1 === target ? "page" : undefined}
            onClick={() => onSelect(index + 1)}
            className={cn(
              "absolute flex flex-col items-center gap-1 rounded-md px-2 py-1.5 text-[11px] text-muted-foreground tabular-nums outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              index + 1 === target && "bg-muted font-medium text-foreground [&_img]:ring-2 [&_img]:ring-foreground/70"
            )}
            style={horizontal ? { width: size, height: "100%", left: start } : { height: size, width: "100%", top: start }}>
            <span className="flex min-h-0 w-full flex-1 items-center justify-center">
              <Thumbnail thumbnails={reader.thumbnails} index={index} />
            </span>
            {index + 1}
          </button>
        ))}
      </div>
    </div>
  )
}

export function PdfPageRail({ reader, target, onTargetChange }: {
  reader: PdfReader
  target: number | null
  onTargetChange: (page: number | null) => void
}) {
  const { t } = useTranslation()
  const host = React.useRef<HTMLDivElement>(null)
  const current = React.useSyncExternalStore(reader.scroll.onPageChange, reader.scroll.getCurrentPage)
  const total = reader.scroll.getTotalPages()
  const [layout, setLayout] = React.useState({ horizontal: false, height: 0 })
  React.useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      const horizontal = width < 600
      setLayout(prev => prev.height === height && prev.horizontal === horizontal ? prev : { height, horizontal })
    })
    observer.observe(host.current!)
    return () => observer.disconnect()
  }, [])

  // Sample long documents across the whole range. Keep the current page exact
  // and let the virtualized list expose every page between ticks.
  const available = Math.max(0, layout.height - 32)
  const tickSpacing = layout.horizontal ? 22 : 9
  const count = Math.min(total, Math.max(3, Math.floor(available / tickSpacing)))
  const active = target ?? current
  const tick = active === 1 ? 0 : active === total ? count - 1
    : Math.min(count - 2, Math.max(1, Math.round((active - 1) * (count - 1) / (total - 1))))
  const items = React.useMemo(() => Array.from({ length: count }, (_, index) => {
    const page = index === tick ? active : 1 + Math.round(index * (total - 1) / (count - 1))
    return { id: String(page), label: t("filePreview.pdf.previewPage", { page }) }
  }), [count, total, active, tick, t])

  return (
    <div ref={host} data-pdf-rail="" className="pointer-events-none absolute inset-0 z-10">
      {total > 1 && available > 0 && (
        <PreviewRail label={t("filePreview.pdf.rail")} items={items} activeId={String(active)}
          highlightActive showPreview={false} itemSize={Math.min(24, Math.floor(available / count))}
          onItemSelect={(item) => onTargetChange(Number(item.id))}
          className="h-full min-h-0 w-6"
          railClassName="pointer-events-auto w-6 self-center [&>button]:w-6 [&>button]:pl-1 [&_span]:shrink-0 [&_span]:rounded-full" />
      )}
      <Dialog.Root modal={false} open={target !== null} onOpenChange={(open) => { if (!open) onTargetChange(null) }}>
        <Dialog.Portal container={host}>
          <Dialog.Popup data-pdf-thumbnails={layout.horizontal ? "bottom" : "left"}
            initialFocus={() => host.current?.querySelector<HTMLElement>('[data-index][aria-current]') ?? true}
            className={cn("pointer-events-auto absolute z-10 flex max-h-full flex-col bg-popover p-2 text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none",
              layout.horizontal
                ? cn("inset-x-0 bottom-0 rounded-t-xl data-starting-style:translate-y-full data-ending-style:translate-y-full", sheetMotion)
                : cn("inset-y-3 left-7 w-36 origin-left rounded-xl", popupMotion))}>
            <div className="mb-1 flex shrink-0 items-center justify-between pl-2">
              <Dialog.Title className="text-xs font-medium">{t("filePreview.pdf.pages")}</Dialog.Title>
              <Dialog.Close render={<Button variant="ghost" size="icon-xs" aria-label={t("common.close")} />}>
                <XIcon />
              </Dialog.Close>
            </div>
            <PageList reader={reader} target={active} horizontal={layout.horizontal} onSelect={(pageNumber) => {
              reader.scroll.scrollToPage({ pageNumber, behavior: "instant" })
              onTargetChange(null)
            }} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
