import * as React from "react"
import { EllipsisIcon, FolderPlusIcon, FoldersIcon, UploadIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { TooltipHint } from "@/components/ui/tooltip"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { GitModeTabs } from "@/features/git/git-ui-primitives"

import type {
  FileBrowserBreadcrumbEntry,
  FileBrowserModel,
} from "../file-browser-data"

import { FileGoToControl } from "./file-go-to-control"
import { FilePathBreadcrumb } from "./file-path-breadcrumb"

export type FileBrowserGitView = {
  root: string
  active: boolean
  controls: { files: string; git: string }
  onChange: (value: string) => void
}

export function FileAddressBar({
  breadcrumb,
  compact = false,
  condensed = false,
  currentDirectory,
  git,
  model,
  onCreateFolder,
  onGoTo,
  onTreeVisibilityChange,
  onUpload,
  treeVisible,
  treePaneId,
  treeToggleRef,
}: {
  breadcrumb: FileBrowserBreadcrumbEntry[]
  compact?: boolean
  condensed?: boolean
  currentDirectory: string | null
  git?: FileBrowserGitView
  model: FileBrowserModel
  onCreateFolder: (directory: string) => void
  onGoTo: (path: string) => Promise<boolean>
  onTreeVisibilityChange?: (visible: boolean, keyboard: boolean) => void
  treePaneId?: string
  treeToggleRef?: React.Ref<HTMLButtonElement>
  onUpload: (directory: string) => void
  treeVisible: boolean
}) {
  const { t } = useTranslation()
  const showGitViews = git && breadcrumb.some((entry) => entry.type === "folder" && entry.path === git.root)
  const treeToggleLabel = treeVisible
    ? t("fileBrowser.hideTree")
    : t("fileBrowser.showTree")

  const actions = [
    { label: t("fileBrowser.createFolder"), icon: FolderPlusIcon, run: onCreateFolder },
    { label: t("fileBrowser.upload"), icon: UploadIcon, run: onUpload },
  ]

  return (
    <div data-file-browser-enter className={cn(
      "flex shrink-0 items-center gap-1",
      compact ? "h-9" : "h-10 px-1"
    )}>
      {onTreeVisibilityChange ? (
        <TooltipHint content={treeToggleLabel}>
          <Button
            ref={treeToggleRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={treeToggleLabel}
            aria-controls={treePaneId}
            aria-expanded={treeVisible}
            aria-pressed={treeVisible}
            onClick={(event) => onTreeVisibilityChange(!treeVisible, event.detail === 0)}
          >
            <FoldersIcon aria-hidden="true" />
          </Button>
        </TooltipHint>
      ) : <span aria-hidden="true" className="size-8 shrink-0" />}
      <FileGoToControl currentDirectory={currentDirectory} onGoTo={onGoTo}>
        <FilePathBreadcrumb
          breadcrumb={breadcrumb}
          compact={compact}
          condensed={condensed}
          model={model}
          onNavigate={onGoTo}
        />
      </FileGoToControl>
      {showGitViews && <div data-file-browser-view-tabs className="mr-1 shrink-0">
        <GitModeTabs
          size="sm"
          className={cn(
            "[--primary:#0285f7] [--primary-foreground:#ffffff]",
            "[--card:var(--tabs-background)] [--foreground:oklch(15%_0_0)] [--muted-foreground:oklch(50%_0_0)]",
            "dark:[--card:#1c1c1c] dark:[--foreground:oklch(96%_0_0)] dark:[--muted-foreground:oklch(62%_0_0)]"
          )}
          value={git.active ? "git" : "files"}
          onChange={git.onChange}
          label={t("fileBrowser.workspaceView")}
          items={[
            { value: "files", label: t("fileBrowser.filesView"), controls: git.controls.files },
            { value: "git", label: "Git", controls: git.controls.git },
          ]}
        />
      </div>}
      {condensed ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("fileBrowser.directoryActions")} />}>
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto">
            {actions.map(({ label, icon: Icon, run }) => (
              <DropdownMenuItem key={label} disabled={!currentDirectory} onClick={() => currentDirectory && run(currentDirectory)}>
                <Icon />{label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : actions.map(({ label, icon: Icon, run }) => (
        <TooltipHint key={label} content={label}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={label}
            disabled={!currentDirectory} onClick={() => currentDirectory && run(currentDirectory)}>
            <Icon />
          </Button>
        </TooltipHint>
      ))}
    </div>
  )
}
