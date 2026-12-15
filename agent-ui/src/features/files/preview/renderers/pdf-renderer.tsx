import * as React from "react"
import { createPortal } from "react-dom"
import {
  I18nPlugin,
  PDFViewer,
  ScrollPlugin,
  SelectionPlugin,
  ZoomMode,
  type PDFViewerRef,
  type PluginRegistry,
} from "@embedpdf/react-pdf-viewer"
import { useTheme } from "next-themes"
import { useTranslation } from "react-i18next"

import { usePreviewSelectionReporter } from "@/features/files/selection"
import { cn } from "@/lib/utils"

import { getPdfReader, pdfConfig, type PdfReader } from "./pdf-reader"
import { PdfPageRail } from "./pdf-page-rail"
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
  const selectionRevisionRef = React.useRef(0)
  const { clearSelection, reportSelection } =
    usePreviewSelectionReporter(fileId)

  const config = React.useMemo(
    () => pdfConfig(source, preference, locale),
    [preference, locale, source]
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
    if (!registry) return
    const plugin = registry.getPlugin<SelectionPlugin>(
      SelectionPlugin.id
    )
    const capability = plugin?.provides()

    if (!capability) {
      return
    }

    const unsubscribe = capability.onSelectionChange((event) => {
      const revision = ++selectionRevisionRef.current

      if (!event.selection) {
        clearSelection()
        return
      }

      const scope = capability.forDocument(event.documentId)
      const formattedSelection = scope.getFormattedSelection()
      const boxes = formattedSelection.flatMap((pageSelection) =>
        pageSelection.segmentRects.map((rect) => ({
          surfaceIndex: pageSelection.pageIndex,
          x: rect.origin.x,
          y: rect.origin.y,
          width: rect.size.width,
          height: rect.size.height,
        }))
      )
      const pageIndexes = [
        ...new Set(
          formattedSelection.map((selection) => selection.pageIndex)
        ),
      ]
      const glyphRange = {
        start: {
          pageIndex: event.selection.start.page,
          glyphIndex: event.selection.start.index,
        },
        end: {
          pageIndex: event.selection.end.page,
          glyphIndex: event.selection.end.index,
        },
      }

      void scope
        .getSelectedText()
        .toPromise()
        .then((pageText) => {
          if (revision !== selectionRevisionRef.current) {
            return
          }

          reportSelection({
            kind: "pdf",
            confidence: "exact",
            coordinateSpace: "pdf-page-points",
            text: pageText.join("\n"),
            boxes,
            pageIndexes,
            glyphRange,
          })
        })
        .catch(() => {
          if (revision !== selectionRevisionRef.current) {
            return
          }

          reportSelection({
            kind: "pdf",
            confidence: "exact",
            coordinateSpace: "pdf-page-points",
            boxes,
            pageIndexes,
            glyphRange,
          })
        })
    })
    return () => {
      selectionRevisionRef.current += 1
      unsubscribe()
      clearSelection()
    }
  }, [registry, clearSelection, reportSelection])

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
        <PDFViewer
          ref={viewerRef}
          config={config}
          onReady={setRegistry}
          className={cn("mx-auto h-full w-full", fitWidth && "max-w-[984px]")}
        />
      </div>
    </div>
  )
}
