import { useReadingPosition } from "../use-reading-position"
import * as React from "react"
import { createPortal } from "react-dom"
import {
  I18nPlugin,
  PDFViewer,
  ScrollPlugin,
  ZoomMode,
  type PDFViewerRef,
  type PluginRegistry,
  type ZoomLevel,
} from "@embedpdf/react-pdf-viewer"
import { useTheme } from "next-themes"
import { useTranslation } from "react-i18next"

import { useFileAssist } from "@/features/files/element-assist/file-assist-provider"
import { usePreviewSelectionReporter, type PdfSelectionPayload } from "@/features/files/selection"
import { cn } from "@/lib/utils"

import { getPdfReader, pdfConfig, type PdfReader } from "./pdf-reader"
import { PdfPageRail } from "./pdf-page-rail"
import { PdfSelectionActions } from "./pdf-selection-actions"
import { PdfToolbar } from "./pdf-toolbar"

export function PdfRenderer({
  fileId,
  source,
  toolbarTarget,
}: {
  fileId: string
  source: string
  toolbarTarget?: HTMLDivElement | null
}) {
  const { resolvedTheme } = useTheme()
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage === "zh-CN" ? "zh-CN" : "en"
  const preference = resolvedTheme === "dark" ? "dark" : "light"
  const viewerRef = React.useRef<PDFViewerRef>(null)
  const [registry, setRegistry] = React.useState<PluginRegistry | null>(null)
  const [reader, setReader] = React.useState<PdfReader | null>(null)
  const [fitWidth, setFitWidth] = React.useState(true)
  const [thumbnailPage, setThumbnailPage] = React.useState<number | null>(null)
  const [searchQuery, setSearchQuery] = React.useState<string | null>(null)
  const searchInput = React.useRef<HTMLInputElement>(null)
  const assist = useFileAssist()
  const fileActions = assist !== null
  const path = assist?.activeFile?.id === fileId ? assist.activeFile.path : undefined
  useReadingPosition<{ page: number; zoom: ZoomLevel }>(path, !!reader, value => {
    if (!reader || value.page > reader.scroll.getTotalPages()) return
    reader.zoom.requestZoom(value.zoom)
    reader.scroll.scrollToPage({ pageNumber: value.page, behavior: "instant" })
  }, save => {
    if (!reader) return () => {}
    const record = () => save({ page: reader.scroll.getCurrentPage(), zoom: reader.zoom.getState().zoomLevel })
    const page = reader.scroll.onPageChange(record)
    const zoom = reader.zoom.onStateChange(record)
    record()
    return () => { page(); zoom() }
  })
  const { clearSelection, reportSelection } =
    usePreviewSelectionReporter(fileId)

  const config = React.useMemo(
    () => pdfConfig(source, preference, locale, fileActions),
    [preference, locale, source, fileActions]
  )

  React.useEffect(() => {
    viewerRef.current?.container?.setTheme(preference)
  }, [preference])

  React.useEffect(() => {
    registry?.getPlugin<I18nPlugin>(I18nPlugin.id)?.provides().setLocale(locale)
  }, [registry, locale])

  React.useEffect(() => {
    const scroll = registry?.getPlugin<ScrollPlugin>(ScrollPlugin.id)?.provides()
    if (!registry || !scroll) return
    return scroll.onLayoutReady(({ documentId, isInitial }) => {
      if (isInitial) setReader(getPdfReader(registry, documentId))
    })
  }, [registry])

  React.useEffect(() => {
    if (!reader) return
    return reader.zoom.onStateChange(({ zoomLevel }) => setFitWidth(zoomLevel === ZoomMode.FitWidth))
  }, [reader])

  React.useEffect(() => {
    if (!reader) return
    const { selection } = reader
    let revision = 0
    let frame = 0
    const update = () => {
      const current = ++revision
      cancelAnimationFrame(frame)
      const { selection: range, selecting } = selection.getState()
      // Read the worker once on release, not on every glyph crossed while dragging.
      if (!range || selecting) {
        clearSelection()
        return
      }
      frame = requestAnimationFrame(() => {
        const pages = selection.getFormattedSelection()
        const payload: PdfSelectionPayload = {
          kind: "pdf", confidence: "exact", coordinateSpace: "pdf-page-points",
          pageIndexes: pages.map(page => page.pageIndex),
          boxes: pages.flatMap(page => page.segmentRects.map(({ origin, size }) => ({
            surfaceIndex: page.pageIndex, ...origin, ...size,
          }))),
          glyphRange: {
            start: { pageIndex: range.start.page, glyphIndex: range.start.index },
            end: { pageIndex: range.end.page, glyphIndex: range.end.index },
          },
        }
        selection.getSelectedText().wait(
          text => { if (current === revision) reportSelection({ ...payload, text: text.join("\n") }) },
          // PDFs can allow selection while denying text extraction.
          () => { if (current === revision) reportSelection(payload) },
        )
      })
    }
    const change = selection.onSelectionChange(update)
    const end = selection.onEndSelection(update)
    return () => {
      revision++
      cancelAnimationFrame(frame)
      change()
      end()
      clearSelection()
    }
  }, [reader, clearSelection, reportSelection])

  const toolbar = reader && (
    <PdfToolbar reader={reader} embedded={Boolean(toolbarTarget)}
      onThumbnails={() => setThumbnailPage(reader.scroll.getCurrentPage())}
      query={searchQuery} setQuery={setSearchQuery} searchInput={searchInput} />
  )
  return (
    <div
      data-pdf-preview=""
      tabIndex={-1}
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-card outline-none [--pdf-canvas:color-mix(in_oklab,var(--foreground)_4%,var(--card))] dark:[--pdf-canvas:var(--background)]"
      onKeyDownCapture={(event) => {
        if (!reader || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") return
        event.preventDefault()
        event.stopPropagation()
        setSearchQuery(searchQuery ?? "")
        searchInput.current?.select()
      }}
    >
      {toolbarTarget ? createPortal(toolbar, toolbarTarget) : (
        <div className="@container flex h-10 shrink-0 items-center px-1.5 shadow-[inset_0_-1px_0_var(--border)]">{toolbar}</div>
      )}
      <div className="relative isolate min-h-0 flex-1 bg-(--pdf-canvas) px-2">
        {reader && <PdfPageRail reader={reader} target={thumbnailPage} onTargetChange={setThumbnailPage} />}
        <div className={cn("relative mx-auto h-full w-full", fitWidth && "max-w-[984px]")}>
          <PDFViewer ref={viewerRef} config={config} onReady={setRegistry} className="h-full w-full" />
          {reader && fileActions && <PdfSelectionActions reader={reader} fileId={fileId} />}
        </div>
      </div>
    </div>
  )
}
