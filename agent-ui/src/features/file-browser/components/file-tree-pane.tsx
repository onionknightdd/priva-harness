import * as React from "react"
import {
  LocateFixedIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipHint } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

import {
  countFileBrowserTreeItems,
  filterFileTree,
  isSameOrDescendantPath,
  type FileBrowserItem,
  type FileBrowserModel,
} from "../file-browser-data"
import { createFileTreeNameMeasurer } from "../file-tree-content-width"
import { FileBrowserTree } from "./file-browser-tree"

export function FileTreePane({
  activeFilePath,
  compact = false,
  initialError,
  initialLoading,
  loadingDirectories,
  model,
  onDeleteRequest,
  onDownload,
  onItemSelect,
  onLocate,
  onRefresh,
  onRetry,
  onUpload,
  onVisibleContentOverflow,
  rootPath,
  selectedItemPath,
}: {
  activeFilePath?: string
  compact?: boolean
  initialError: string | null
  initialLoading: boolean
  loadingDirectories: Set<string>
  model: FileBrowserModel
  onDeleteRequest: (item: FileBrowserItem) => void
  onDownload: (item: FileBrowserItem) => void
  onItemSelect: (
    path: string,
    shouldLoadDirectory: boolean
  ) => Promise<void>
  onLocate: (path: string) => Promise<boolean>
  onRefresh: () => Promise<void>
  onRetry: () => Promise<void>
  onUpload: (directory: string) => void
  onVisibleContentOverflow?: (overflowPx: number) => void
  rootPath: string | null
  selectedItemPath: string | null
}) {
  const { t } = useTranslation()
  const searchRef = React.useRef<HTMLInputElement>(null)
  const treeScrollRef = React.useRef<HTMLDivElement>(null)
  const announcementTimerRef = React.useRef<number | null>(null)
  const reportVisibleOverflowRef = React.useRef<() => void>(
    () => undefined
  )
  const [query, setQuery] = React.useState("")
  const [refreshing, setRefreshing] = React.useState(false)
  const [announcement, setAnnouncement] = React.useState("")
  const [locating, setLocating] = React.useState(false)
  const [locateRequest, setLocateRequest] = React.useState<{ path: string; keyboard: boolean }>()
  const [locateError, setLocateError] = React.useState("")
  const filter = React.useMemo(() => filterFileTree(model, rootPath, query), [model, rootPath, query])
  const itemCount = React.useMemo(() => countFileBrowserTreeItems(model, rootPath), [model, rootPath])
  const showingTarget = filter && locateRequest && !filter.matches.has(locateRequest.path)
  const locateDisabled = !activeFilePath
    ? t("fileBrowser.locateEmpty")
    : !rootPath || !isSameOrDescendantPath(activeFilePath, rootPath)
      ? t("fileBrowser.locateOutside")
      : null
  const locateLabel = t("fileBrowser.locate")

  const changeQuery = (value: string) => {
    setLocateRequest(undefined)
    setLocateError("")
    setQuery(value)
  }

  const handleLocate = async (keyboard: boolean) => {
    if (!activeFilePath || locateDisabled || locating) return
    setLocating(true)
    setLocateError("")
    try {
      if (await onLocate(activeFilePath)) {
        setLocateRequest({ path: activeFilePath, keyboard })
      } else {
        setLocateError(t("fileBrowser.locateMissing"))
      }
    } catch (error) {
      setLocateError(error instanceof Error ? error.message : String(error))
    } finally {
      setLocating(false)
    }
  }

  React.useEffect(
    () => () => {
      if (announcementTimerRef.current !== null) {
        window.clearTimeout(announcementTimerRef.current)
      }
    },
    []
  )

  const handleVisibleRowsChange = React.useCallback(() => {
    reportVisibleOverflowRef.current()
  }, [])

  React.useEffect(() => {
    const root = treeScrollRef.current

    if (!root || !onVisibleContentOverflow) {
      reportVisibleOverflowRef.current = () => undefined
      return
    }

    let reportFrame = 0
    const nameMeasurer = createFileTreeNameMeasurer(root.ownerDocument)
    const visibleSlots = new Set<HTMLElement>()
    const observedSlots = new Set<HTMLElement>()

    const measureVisibleOverflow = () => {
      const connectedSlots = [...visibleSlots].filter(
        (slot) => slot.isConnected
      )

      if (connectedSlots.length > 0) {
        onVisibleContentOverflow(nameMeasurer.measure(connectedSlots))
      }
    }

    // Measuring forces layout. Wait one painted frame so newly expanded rows
    // are on screen before the measurement and the panel fit that follows.
    const reportVisibleOverflow = () => {
      window.cancelAnimationFrame(reportFrame)
      reportFrame = window.requestAnimationFrame(() => {
        reportFrame = window.requestAnimationFrame(measureVisibleOverflow)
      })
    }

    reportVisibleOverflowRef.current = reportVisibleOverflow

    const fonts = root.ownerDocument.fonts
    const handleFontsChanged = () => {
      nameMeasurer.clearCache()
      reportVisibleOverflowRef.current()
    }
    fonts.addEventListener("loadingdone", handleFontsChanged)
    fonts.addEventListener("loadingerror", handleFontsChanged)
    const cleanUpFontListeners = () => {
      fonts.removeEventListener("loadingdone", handleFontsChanged)
      fonts.removeEventListener("loadingerror", handleFontsChanged)
    }

    if (typeof IntersectionObserver === "undefined") {
      const reportAllRows = () => {
        const slots = root.querySelectorAll<HTMLElement>(
          "[data-file-tree-name]"
        )

        if (slots.length > 0) {
          onVisibleContentOverflow(nameMeasurer.measure(slots))
        }
      }

      reportVisibleOverflowRef.current = reportAllRows
      reportAllRows()

      return () => {
        cleanUpFontListeners()
        nameMeasurer.dispose()
        reportVisibleOverflowRef.current = () => undefined
      }
    }

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const slot = entry.target

          if (!(slot instanceof HTMLElement)) {
            continue
          }

          if (entry.isIntersecting) {
            visibleSlots.add(slot)
          } else {
            visibleSlots.delete(slot)
          }
        }

        reportVisibleOverflow()
      },
      {
        root,
        rootMargin: "64px 0px",
      }
    )

    const observeRows = () => {
      for (const slot of observedSlots) {
        if (!slot.isConnected) {
          intersectionObserver.unobserve(slot)
          observedSlots.delete(slot)
          visibleSlots.delete(slot)
        }
      }

      for (const slot of root.querySelectorAll<HTMLElement>(
        "[data-file-tree-name]"
      )) {
        if (!observedSlots.has(slot)) {
          observedSlots.add(slot)
          intersectionObserver.observe(slot)
        }
      }
    }

    const mutationObserver = new MutationObserver(observeRows)
    mutationObserver.observe(root, { childList: true, subtree: true })
    observeRows()

    return () => {
      window.cancelAnimationFrame(reportFrame)
      mutationObserver.disconnect()
      intersectionObserver.disconnect()
      cleanUpFontListeners()
      nameMeasurer.dispose()
      reportVisibleOverflowRef.current = () => undefined
    }
  }, [onVisibleContentOverflow])

  const announceAction = React.useCallback((message: string) => {
    setAnnouncement(message)

    if (announcementTimerRef.current !== null) {
      window.clearTimeout(announcementTimerRef.current)
    }

    announcementTimerRef.current = window.setTimeout(
      () => setAnnouncement(""),
      2200
    )
  }, [])

  const handleRefresh = async () => {
    if (refreshing) {
      return
    }

    setRefreshing(true)

    try {
      await onRefresh()
      announceAction(t("fileBrowser.refreshed"))
    } catch (error) {
      announceAction(
        error instanceof Error ? error.message : String(error)
      )
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b p-1.5">
        <div className="relative min-w-0 flex-1">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={searchRef}
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query && !event.nativeEvent.isComposing) {
                event.stopPropagation()
                changeQuery("")
              }
            }}
            aria-label={t("fileBrowser.searchLabel")}
            placeholder={t("fileBrowser.searchPlaceholder")}
            className={cn("h-8 rounded-full border-0 bg-muted/50 pl-8 text-xs shadow-none focus-visible:ring-2", query && "pr-7")}
          />
          {query && (
            <Button
              type="button" variant="ghost" size="icon-xs"
              className="absolute top-1/2 right-1 -translate-y-1/2 rounded-full"
              aria-label={t("fileBrowser.clearFilter")}
              onClick={() => { changeQuery(""); searchRef.current?.focus() }}
            >
              <XIcon />
            </Button>
          )}
        </div>
        <TooltipHint content={locateDisabled ?? locateLabel}>
          <Button
            type="button" variant="ghost" size="icon-sm"
            aria-label={locateLabel}
            aria-description={locateDisabled ?? undefined}
            aria-disabled={Boolean(locateDisabled) || locating}
            aria-busy={locating}
            className="rounded-full aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent"
            onClick={(event) => void handleLocate(event.detail === 0)}
          >
            <LocateFixedIcon />
          </Button>
        </TooltipHint>
        <TooltipHint content={t("fileBrowser.refresh")}>
          <Button
            type="button" variant="ghost" size="icon-sm"
            className="rounded-full"
            disabled={refreshing || !rootPath}
            aria-label={t("fileBrowser.refresh")}
            aria-busy={refreshing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCwIcon className={cn(refreshing && "motion-safe:animate-spin")} />
          </Button>
        </TooltipHint>
      </div>
      {locateError && <p role="alert" className="px-2 py-1 text-xs text-destructive">{locateError}</p>}
      <div
        ref={treeScrollRef}
        data-file-tree-scroll
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pb-2 [scrollbar-gutter:stable] @container/file-tree"
      >
        {initialLoading ? (
          <div
            role="status"
            aria-label={t("fileBrowser.loadingDirectory")}
            className="space-y-2 p-1"
          >
            {Array.from({ length: 7 }, (_, index) => (
              <Skeleton
                key={index}
                className="h-8"
                style={{ width: `${82 - (index % 3) * 9}%` }}
              />
            ))}
          </div>
        ) : initialError || !rootPath ? (
          <div className="flex min-h-48 flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm text-destructive">
              {t("fileBrowser.loadFailed")}
            </p>
            {initialError && (
              <p className="max-w-sm text-xs text-muted-foreground">
                {initialError}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void onRetry()}
            >
              <RefreshCwIcon aria-hidden="true" />
              {t("fileBrowser.retry")}
            </Button>
          </div>
        ) : (
          <FileBrowserTree
            key={rootPath}
            compact={compact}
            loadingDirectories={loadingDirectories}
            model={model}
            filter={showingTarget ? null : filter}
            locateRequest={locateRequest}
            rootPath={rootPath}
            selectedItemPath={selectedItemPath}
            onActionFeedback={announceAction}
            onDeleteRequest={onDeleteRequest}
            onDownload={onDownload}
            onItemSelect={onItemSelect}
            onUpload={onUpload}
            onVisibleRowsChange={handleVisibleRowsChange}
          />
        )}
      </div>
      <div
        className={cn(
          "flex shrink-0 items-center border-t text-xs text-muted-foreground",
          compact ? "h-7 px-2" : "h-9 px-3"
        )}
      >
        {showingTarget ? (
          <Button type="button" variant="link" size="xs" className="px-0"
            onClick={() => { setLocateRequest(undefined); searchRef.current?.focus() }}>
            {t("fileBrowser.backToFilter")}
          </Button>
        ) : (
          <span role="status">{filter
            ? t("fileBrowser.matchCount", { count: filter.matches.size })
            : t("fileBrowser.itemCount", { count: itemCount })}</span>
        )}
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  )
}
