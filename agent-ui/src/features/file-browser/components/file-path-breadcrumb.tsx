import * as React from "react"
import { ChevronDownIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

import {
  getFileBrowserChildFolders,
  type FileBrowserBreadcrumbEntry,
  type FileBrowserModel,
} from "../file-browser-data"
import { SearchablePathMenuContent } from "./searchable-path-menu"
import { TooltipHint } from "@/components/ui/tooltip"

type VisibleBreadcrumbEntry =
  | { entry: FileBrowserBreadcrumbEntry; type: "item" }
  | { entries: FileBrowserBreadcrumbEntry[]; type: "collapsed" }

function getVisibleBreadcrumbEntries(
  path: FileBrowserBreadcrumbEntry[],
  condensed: boolean
): VisibleBreadcrumbEntry[] {
  if (path.length <= (condensed ? 1 : 4)) {
    return path.map((entry) => ({ entry, type: "item" }))
  }

  const visible = new Set(condensed
    ? [path.length - 1]
    : [0, path.length - 3, path.length - 2, path.length - 1])
  const entries: VisibleBreadcrumbEntry[] = []
  for (const [index, entry] of path.entries()) {
    if (visible.has(index)) entries.push({ entry, type: "item" })
    else {
      const previous = entries.at(-1)
      if (previous?.type === "collapsed") previous.entries.push(entry)
      else entries.push({ entries: [entry], type: "collapsed" })
    }
  }
  return entries
}

function CollapsedPathMenu({
  entries,
  onNavigate,
}: {
  entries: FileBrowserBreadcrumbEntry[]
  onNavigate: (path: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("fileBrowser.openCollapsedPath")}
          />
        }
      >
        <BreadcrumbEllipsis />
      </DropdownMenuTrigger>
      <SearchablePathMenuContent
        entries={entries}
        open={open}
        onNavigate={onNavigate}
      />
    </DropdownMenu>
  )
}

function PathItem({
  compact = false,
  current,
  entry,
  model,
  onNavigate,
}: {
  compact?: boolean
  current: boolean
  entry: FileBrowserBreadcrumbEntry
  model: FileBrowserModel
  onNavigate: (path: string) => void
}) {
  const { t } = useTranslation()
  const [directoryMenuOpen, setDirectoryMenuOpen] = React.useState(false)
  const childFolders = getFileBrowserChildFolders(model, entry.path)
  const hasDirectoryOptions = childFolders.length > 1

  return (
    <div
      className="inline-flex min-w-0 items-center rounded-md"
      data-current={current || undefined}
    >
      <TooltipHint content={entry.path}>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-current={current ? "location" : undefined}
          className={cn(
            "min-w-0 shrink font-normal data-[current=true]:bg-muted data-[current=true]:text-foreground",
            hasDirectoryOptions && "rounded-r-none",
            current ? "max-w-64" : "max-w-28 text-muted-foreground",
            compact ? "px-0.5 text-xs" : "px-1.5 text-sm"
          )}
          data-current={current || undefined}
          onClick={() => onNavigate(entry.path)}
        >
          <span className="truncate">{entry.name}</span>
        </Button>
      </TooltipHint>
      {hasDirectoryOptions && (
        <DropdownMenu
          open={directoryMenuOpen}
          onOpenChange={setDirectoryMenuOpen}
        >
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className={cn("rounded-l-none", compact && "size-5")}
                aria-label={t("fileBrowser.openDirectories", {
                  directory: entry.name,
                })}
              />
            }
          >
            <ChevronDownIcon aria-hidden="true" />
          </DropdownMenuTrigger>
          <SearchablePathMenuContent
            entries={childFolders}
            open={directoryMenuOpen}
            onNavigate={onNavigate}
          />
        </DropdownMenu>
      )}
    </div>
  )
}

export function FilePathBreadcrumb({
  breadcrumb,
  compact = false,
  condensed = false,
  model,
  onNavigate,
}: {
  breadcrumb: FileBrowserBreadcrumbEntry[]
  compact?: boolean
  condensed?: boolean
  model: FileBrowserModel
  onNavigate: (path: string) => void
}) {
  const entries = getVisibleBreadcrumbEntries(breadcrumb, condensed)
  const currentPath = breadcrumb.at(-1)?.path

  return (
    <Breadcrumb className="min-w-0 shrink overflow-hidden">
      <BreadcrumbList
        className={cn(
          "flex-nowrap overflow-hidden",
          compact ? "gap-0 text-xs sm:gap-0" : "gap-0 text-sm sm:gap-0.5"
        )}
      >
        {entries.map((entry, index) => (
          <React.Fragment
            key={entry.type === "item" ? entry.entry.path : `collapsed:${entry.entries[0].path}`}
          >
            {index > 0 && (
              <BreadcrumbSeparator
                className={cn(
                  "shrink-0",
                  compact && "mx-0 [&>svg]:size-3"
                )}
              />
            )}
            <BreadcrumbItem
              className={cn("min-w-0", entry.type === "collapsed" ? "shrink-0" : entry.entry.path === currentPath ? "shrink" : "shrink-[4]", compact && "gap-0")}
            >
              {entry.type === "collapsed" ? (
                <CollapsedPathMenu
                  entries={entry.entries}
                  onNavigate={onNavigate}
                />
              ) : (
                <PathItem
                  compact={compact}
                  entry={entry.entry}
                  current={entry.entry.path === currentPath}
                  model={model}
                  onNavigate={onNavigate}
                />
              )}
            </BreadcrumbItem>
          </React.Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
