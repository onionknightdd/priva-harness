import type * as React from "react"
import {
  CopyIcon,
  DownloadIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { writeClipboardText } from "@/lib/clipboard"

import {
  getFileBrowserParentPath,
  type FileBrowserItem,
} from "../file-browser-data"

export function FileTreeItemMenu({
  children,
  items,
  path,
  onPathChange,
  onActionFeedback,
  onDeleteRequest,
  onDownload,
  onUpload,
}: {
  children: React.ReactElement
  items: Record<string, FileBrowserItem>
  path?: string
  onPathChange: (path?: string) => void
  onActionFeedback: (message: string) => void
  onDeleteRequest?: (target: FileBrowserItem) => void
  onDownload?: (target: FileBrowserItem) => void
  onUpload?: (directory: string) => void
}) {
  const { t } = useTranslation()
  if (!onDeleteRequest || !onDownload || !onUpload) return children
  const item = path ? items[path] : undefined
  const uploadDirectory = item && (item.type === "folder"
    ? item.path
    : item.parentPath ?? getFileBrowserParentPath(item.path))

  // A single trigger handles keyboard, long press and right click across
  // the virtual list. Resolve the row at open time, not from the selection.
  return (
    <ContextMenu
      onOpenChange={(open, details) => {
        if (!open) return
        const target = details.event.target
        const row = target instanceof Element ? target.closest<HTMLElement>("[data-file-tree-item-id]") : null
        const id = row?.dataset.fileTreeItemId
        if (!id || !items[id] || row?.inert) return details.cancel()
        onPathChange(id)
      }}
      onOpenChangeComplete={open => { if (!open) onPathChange() }}
    >
      <ContextMenuTrigger render={children} />
      {item && <ContextMenuContent>
        <ContextMenuItem
          onClick={() => {
            void writeClipboardText(item.path)
              .then(() =>
                onActionFeedback(
                  t("fileBrowser.pathCopied", { path: item.path })
                )
              )
              .catch(() =>
                onActionFeedback(t("fileBrowser.copyPathFailed"))
              )
          }}
        >
          <CopyIcon aria-hidden="true" />
          {t("fileBrowser.contextMenu.copyPath")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={item.type === "folder"}
          onClick={() => onDownload(item)}
        >
          <DownloadIcon aria-hidden="true" />
          {t("fileBrowser.contextMenu.download")}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!uploadDirectory}
          onClick={() => {
            if (uploadDirectory) {
              onUpload(uploadDirectory)
            }
          }}
        >
          <UploadIcon aria-hidden="true" />
          {t("fileBrowser.contextMenu.uploadHere")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onClick={() => onDeleteRequest(item)}
        >
          <Trash2Icon aria-hidden="true" />
          {t("fileBrowser.contextMenu.delete")}
        </ContextMenuItem>
      </ContextMenuContent>}
    </ContextMenu>
  )
}
