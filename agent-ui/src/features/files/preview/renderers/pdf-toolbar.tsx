import * as React from "react"
import { ZoomMode, type ZoomLevel } from "@embedpdf/react-pdf-viewer"
import {
  ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ChevronUpIcon, HandIcon,
  LayoutGridIcon, ListTreeIcon, MinusIcon, PlusIcon, RotateCcwIcon, RotateCwIcon,
  SearchIcon, SlidersHorizontalIcon, XIcon, ZoomInIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { TooltipHint } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

import type { PdfReader } from "./pdf-reader"

function ToolButton({ label, children, ...props }: React.ComponentProps<typeof Button> & { label: string }) {
  return (
    <TooltipHint content={label}>
      <Button type="button" variant="ghost" size="icon-sm" className="size-7 @max-[310px]:size-6 @min-[360px]:size-8"
        aria-label={label} {...props}>{children}</Button>
    </TooltipHint>
  )
}

function PageControls({ scroll }: Pick<PdfReader, "scroll">) {
  const { t } = useTranslation(undefined, { keyPrefix: "filePreview.pdf" })
  const page = React.useSyncExternalStore(scroll.onPageChange, scroll.getCurrentPage)
  const [draft, setDraft] = React.useState<string | null>(null)
  const total = scroll.getTotalPages()
  function goTo(pageNumber: number) {
    if (pageNumber > 0 && pageNumber <= total && pageNumber !== page) {
      scroll.scrollToPage({ pageNumber, behavior: "instant" })
    }
  }
  return (
    <div className="flex shrink-0 items-center">
      <ToolButton label={t("previous")} disabled={page <= 1} onClick={() => goTo(page - 1)}><ChevronLeftIcon /></ToolButton>
      <Input aria-label={t("page")} inputMode="numeric" enterKeyHint="go" autoComplete="off"
        className="h-6 rounded-sm border-transparent bg-muted px-0 py-0 text-center text-xs shadow-none md:text-xs dark:bg-muted"
        style={{ width: Math.max(28, String(total).length * 8 + 10) }}
        value={draft ?? page}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value.replace(/\D/g, ""))}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== "Escape") return
          event.preventDefault()
          event.stopPropagation()
          if (event.key === "Enter") goTo(Number(event.currentTarget.value))
          event.currentTarget.blur()
        }}
        onBlur={() => setDraft(null)}
      />
      <span className="mx-1.5 text-muted-foreground">/</span>
      <span className="mr-0.5 text-muted-foreground">{total}</span>
      <ToolButton label={t("next")} disabled={page >= total} onClick={() => goTo(page + 1)}><ChevronRightIcon /></ToolButton>
    </div>
  )
}

function ZoomControls({ zoom, scroll }: Pick<PdfReader, "zoom" | "scroll">) {
  const { t } = useTranslation(undefined, { keyPrefix: "filePreview.pdf" })
  const state = React.useSyncExternalStore(zoom.onStateChange, zoom.getState)
  const options: { value: ZoomLevel; label: string }[] = [
    { value: ZoomMode.FitWidth, label: t("width") },
    { value: ZoomMode.FitPage, label: t("fit") },
    ...[25, 50, 75, 100, 125, 150, 200, 400, 800, 1600].map(percent => ({ value: percent / 100, label: percent + "%" })),
  ]
  return (
    <div className="flex shrink-0 items-center">
      <ToolButton label={t("out")} onClick={() => zoom.zoomOut()}><MinusIcon /></ToolButton>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="sm" aria-label={t("zoom")}
          className="h-7 min-w-14 gap-0.5 px-1 text-xs font-normal tabular-nums" />}>
          {Math.round(state.currentZoomLevel * 100)}%<ChevronDownIcon className="size-3 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-auto">
          <DropdownMenuRadioGroup value={String(state.zoomLevel)} aria-label={t("zoom")} onValueChange={(value) => {
            const option = options.find(entry => String(entry.value) === value)
            if (!option) return
            const pageNumber = scroll.getCurrentPage()
            zoom.requestZoom(option.value)
            if (option.value === ZoomMode.FitPage) scroll.scrollToPage({ pageNumber, behavior: "instant" })
          }}>
            {options.map(({ value, label }) => (
              <DropdownMenuRadioItem key={value} value={String(value)} closeOnClick className="text-xs tabular-nums">
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <ToolButton label={t("in")} onClick={() => zoom.zoomIn()}><PlusIcon /></ToolButton>
    </div>
  )
}

function ReadingMenuItems({ commands, ui, onThumbnails }: Pick<PdfReader, "commands" | "ui"> & { onThumbnails: () => void }) {
  const { t } = useTranslation(undefined, { keyPrefix: "filePreview.pdf" })
  const layoutGroup = (label: string, options: string[]) => (
    <DropdownMenuRadioGroup aria-label={label} value={options.find(id => commands.resolve(id).active)}
      onValueChange={(id) => commands.execute(id)}>
      {options.map(id => <DropdownMenuRadioItem key={id} value={id} className="text-xs" closeOnClick>
        {commands.resolve(id).label}
      </DropdownMenuRadioItem>)}
    </DropdownMenuRadioGroup>
  )
  return (
    <>
      <DropdownMenuItem onClick={onThumbnails}><LayoutGridIcon />{t("thumbnails")}</DropdownMenuItem>
      <DropdownMenuCheckboxItem checked={ui.isSidebarOpen("left", "main", "outline-panel")} closeOnClick
        onCheckedChange={() => ui.toggleSidebar("left", "main", "outline-panel")}><ListTreeIcon />{t("outline")}</DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => commands.execute("rotate:counter-clockwise")}><RotateCcwIcon />{t("left")}</DropdownMenuItem>
      <DropdownMenuItem onClick={() => commands.execute("rotate:clockwise")}><RotateCwIcon />{t("right")}</DropdownMenuItem>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>{t("layout")}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-auto">
          {layoutGroup(t("spread"), ["spread:none", "spread:odd", "spread:even"])}
          <DropdownMenuSeparator />
          {layoutGroup(t("scroll"), ["scroll:vertical", "scroll:horizontal"])}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem checked={commands.resolve("pan:toggle").active} closeOnClick
        onCheckedChange={() => commands.execute("pan:toggle")}><HandIcon />{t("pan")}</DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={commands.resolve("zoom:marquee").active} closeOnClick
        onCheckedChange={() => commands.execute("zoom:marquee")}><ZoomInIcon />{t("marquee")}</DropdownMenuCheckboxItem>
    </>
  )
}

function PdfSearch({ reader: { search, scroll }, input, query, onChange, onClose }: {
  query: string
  onChange: (value: string) => void
  reader: PdfReader
  input: React.RefObject<HTMLInputElement | null>
  onClose: () => void
}) {
  const { t } = useTranslation(undefined, { keyPrefix: "filePreview.pdf" })
  const state = React.useSyncExternalStore(search.onStateChange, search.getState)
  const pending = state.query !== query.trim() || state.loading
  const hit = state.results[state.activeResultIndex]
  const canMove = !pending && Boolean(hit)
  React.useEffect(() => {
    input.current?.focus()
  }, [input])
  React.useEffect(() => {
    const timer = window.setTimeout(() => search.searchAllPages(query.trim()), query.trim() ? 180 : 0)
    return () => window.clearTimeout(timer)
  }, [search, query])
  React.useEffect(() => {
    if (!pending && hit) scroll.scrollToPage({
      pageNumber: hit.pageIndex + 1, pageCoordinates: hit.rects[0]?.origin, alignX: 50, alignY: 35, behavior: "instant",
    })
  }, [scroll, hit, pending])
  return (
    <div className="flex w-full min-w-0 items-center gap-0.5">
      <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md bg-muted px-2 text-muted-foreground focus-within:ring-1 focus-within:ring-ring">
        <SearchIcon className="size-3.5 shrink-0" />
        <input ref={input} aria-label={t("search")} placeholder={t("search")} value={query}
          className="min-w-0 flex-1 bg-transparent text-foreground outline-none"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              onClose()
            } else if (event.key === "Enter" && canMove) {
              event.preventDefault()
              if (event.shiftKey) search.previousResult()
              else search.nextResult()
            }
          }} />
        <span role="status" className="shrink-0 text-[11px]">{!query.trim() ? "" : pending ? "…" : state.total ? `${state.activeResultIndex + 1} / ${state.total}` : t("none")}</span>
      </div>
      <ToolButton label={t("previousMatch")} disabled={!canMove} onClick={() => search.previousResult()}><ChevronUpIcon /></ToolButton>
      <ToolButton label={t("nextMatch")} disabled={!canMove} onClick={() => search.nextResult()}><ChevronDownIcon /></ToolButton>
      <ToolButton label={t("closeSearch")} onClick={onClose}><XIcon /></ToolButton>
    </div>
  )
}

export function PdfToolbar({ reader, embedded, query, setQuery, searchInput, onThumbnails }: {
  reader: PdfReader
  embedded: boolean
  query: string | null
  setQuery: (query: string | null) => void
  searchInput: React.RefObject<HTMLInputElement | null>
  onThumbnails: () => void
}) {
  const { t } = useTranslation(undefined, { keyPrefix: "filePreview.pdf" })
  const trigger = React.useRef<HTMLButtonElement>(null)
  return (
    <div role="group" aria-label={t("toolbar")} data-pdf-tools={embedded ? "inline" : "row"}
      className={cn("flex items-center justify-between text-xs tabular-nums", embedded ? "min-w-80 gap-1.5" : "w-full")}>
      {query !== null ? (
        <PdfSearch reader={reader} input={searchInput} query={query} onChange={setQuery} onClose={() => {
          reader.search.stopSearch()
          setQuery(null)
          requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
        }} />
      ) : (
        <>
          <PageControls scroll={reader.scroll} />
          {embedded && <span className="h-4 w-px bg-border" />}
          <ZoomControls zoom={reader.zoom} scroll={reader.scroll} />
          <div className="flex shrink-0 items-center">
            <ToolButton ref={trigger} label={t("search")} onClick={() => setQuery("")}><SearchIcon /></ToolButton>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("tools")}
                className="size-7 @max-[310px]:size-6 @min-[360px]:size-8" />}>
                <SlidersHorizontalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto [&_[role^=menuitem]]:text-xs">
                <ReadingMenuItems commands={reader.commands} ui={reader.ui} onThumbnails={onThumbnails} />
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </>
      )}
    </div>
  )
}
