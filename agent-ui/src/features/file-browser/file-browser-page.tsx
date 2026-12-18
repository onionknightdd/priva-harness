import * as React from "react"
import { useTranslation } from "react-i18next"

import { RichFilePreview, type FilePreviewMode } from "@/features/files"
import { canEditOfficeFile } from "@/features/files/model/file.types"
import { useIsMobile } from "@/hooks/use-mobile"
import { startFileDownload } from "@/lib/api/sandbox-files"
import { cn } from "@/lib/utils"

import { FileAddressBar } from "./components/file-address-bar"
import { FileBrowserWorkspace } from "./components/file-browser-workspace"
import {
  CreateFolderDialog,
  DeletePathDialog,
} from "./components/file-operation-dialogs"
import { FileTreePane } from "./components/file-tree-pane"
import { getFileBrowserParentPath, type FileBrowserItem } from "./file-browser-data"
import { RecoveredTree, useFileRecovery, useRecoverableBrowser } from "./use-file-recovery"
import { watchOfficeFile } from "./office-file-watch"
import { FILE_SPLIT_MIN_WIDTH, useTreePanelVisibility } from "./use-tree-panel-visibility"
import { useOptionalWorkspaceFiles } from "@/features/workspace"
import { createGitDecorations } from "@/features/git/git-data"
import { useGitRepository } from "@/features/git/use-git-repository"
import { dispatchGitUpdated, GIT_UPDATED_EVENT, type GitUpdatedDetail } from "@/lib/api/git-repository"
import { FileGitStatusProvider } from "./components/file-git-status"
import { FileGitWorkspace } from "./components/file-git-workspace"

type FileBrowserPageProps = {
  active?: boolean
  className?: string
  compact?: boolean
  initialDirectory?: string
}

export function FileBrowserPage(props: FileBrowserPageProps) {
  const browser = useRecoverableBrowser(props.active, props.compact)
  return <FileBrowserContent browser={browser} {...props} />
}

export function FileBrowserContent({
  browser,
  active = true,
  className,
  compact = false,
  initialDirectory,
}: FileBrowserPageProps & { browser: ReturnType<typeof useRecoverableBrowser> }) {
  const { t } = useTranslation()
  const { openPath } = browser
  const workspaceFiles = useOptionalWorkspaceFiles()
  const [requestedMode, setPreviewMode] = React.useState<{ path: string; mode: FilePreviewMode }>()
  const isMobile = useIsMobile()
  const pageRef = React.useRef<HTMLDivElement>(null)
  const treePaneId = React.useId()
  const treeToggleRef = React.useRef<HTMLButtonElement>(null)
  const gitWorkspaceId = React.useId()
  const filesWorkspaceId = React.useId()
  const uploadInputRef = React.useRef<HTMLInputElement>(null)
  const uploadDirectoryRef = React.useRef<string | null>(null)
  const announcementTimerRef = React.useRef<number | null>(null)
  const [createFolderDirectory, setCreateFolderDirectory] = React.useState<
    string | null
  >(null)
  const [deleteTarget, setDeleteTarget] = React.useState<FileBrowserItem | null>(
    null
  )
  const [announcement, setAnnouncement] = React.useState("")
  const [view, setView] = React.useState("files")
  const [gitViewRoot, setGitViewRoot] = React.useState<string | null>(null)
  const [changesRequest, setChangesRequest] = React.useState(0)
  const [narrowContainer, setNarrowContainer] = React.useState<boolean>()
  const narrow = isMobile || (narrowContainer ?? true)
  const [initializedDirectory, setInitializedDirectory] = React.useState<string | undefined>()
  const filesNeedRefresh = React.useRef(false)
  const { goToDirectory, refreshLoadedDirectories, refreshOpenedFiles } = browser
  const gitCwd = initialDirectory && initialDirectory !== initializedDirectory ? initialDirectory : browser.currentDirectory
  const handleGitMutation = React.useCallback(() => {
    void refreshLoadedDirectories().catch((error: unknown) => setAnnouncement(error instanceof Error ? error.message : String(error)))
    void refreshOpenedFiles()
  }, [refreshLoadedDirectories, refreshOpenedFiles])
  const git = useGitRepository({ cwd: gitCwd, active })
  const gitDecorations = React.useMemo(() => createGitDecorations(git.repository), [git.repository])
  // Keep the return control available during a refresh failure in an open repository.
  const gitRoot = git.repository ? git.repository.root : view === "git" ? gitViewRoot : null
  const changeView = (next: string) => {
    if (next === view) return
    if (next === "files") setView("files")
    else if (next === "git" && git.repository?.root) {
      setGitViewRoot(git.repository.root)
      setView("git")
    }
  }

  React.useEffect(() => {
    if (view !== "git") return
    if ((git.repository && !git.repository.root) ||
      (gitViewRoot && browser.breadcrumb.length > 0 && !browser.breadcrumb.some((entry) => entry.path === gitViewRoot))) {
      setView("files")
    }
  }, [browser.breadcrumb, git.repository, gitViewRoot, view])

  const panels = useTreePanelVisibility(narrow, browser.restored?.view?.tree)
  const directoryRequest = compact && active ? workspaceFiles?.pendingDirectory : null
  const hasDrafts = browser.total > 0
  const linked = browser.linked
  const consumedRequest = React.useRef<typeof directoryRequest>(null)
  const revealDirectory = React.useEffectEvent((gitRoot: string | null) => {
    if (gitRoot) {
      setGitViewRoot(gitRoot)
      // A direct link to changes should leave history and any narrow-screen preview.
      setChangesRequest((revision) => revision + 1)
      setView("git")
    } else {
      setView("files")
      panels.setVisibility(true, true)
    }
  })
  React.useEffect(() => {
    if (!initialDirectory || !browser.rootPath) return
    const request = directoryRequest?.cwd === initialDirectory && directoryRequest !== consumedRequest.current
      ? directoryRequest : null
    if (!request && initializedDirectory === initialDirectory) return
    // Recovery restores its own folder alongside the preview. Avoid a
    // second navigation through the session cwd and all its ancestors.
    if (!initializedDirectory && !linked && hasDrafts) {
      setInitializedDirectory(initialDirectory)
      return
    }
    let cancelled = false
    void goToDirectory(initialDirectory).then((loaded) => {
      if (cancelled) return
      setInitializedDirectory(initialDirectory)
      if (request) {
        consumedRequest.current = request
        if (loaded) revealDirectory(request.gitRoot)
      }
    })
    return () => { cancelled = true }
  }, [browser.rootPath, directoryRequest, goToDirectory, initialDirectory, initializedDirectory, linked, hasDrafts])

  React.useLayoutEffect(() => {
    if (!pageRef.current) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setNarrowContainer(entry.contentRect.width < FILE_SPLIT_MIN_WIDTH)
    })
    observer.observe(pageRef.current)
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    if (!gitCwd) return
    if (active && filesNeedRefresh.current) {
      filesNeedRefresh.current = false
      handleGitMutation()
    }
    const onGitUpdated = (event: Event) => {
      const detail = (event as CustomEvent<GitUpdatedDetail>).detail
      if (detail?.action && ["stage", "unstage", "fetch", "set-upstream", "push"].includes(detail.action)) return
      if (!detail || detail.cwd === gitCwd || (detail.root && (gitCwd === detail.root || gitCwd.startsWith(`${detail.root.replace(/\/$/, "")}/`)))) {
        if (active) handleGitMutation()
        else filesNeedRefresh.current = true
      }
    }
    window.addEventListener(GIT_UPDATED_EVENT, onGitUpdated)
    return () => window.removeEventListener(GIT_UPDATED_EVENT, onGitUpdated)
  }, [active, gitCwd, handleGitMutation])
  const previewActive = active && view === "files"
  const currentFile = browser.openedFiles.find(file => file.id === browser.activeFileId)
  const watchPath = previewActive && currentFile && canEditOfficeFile(currentFile) ? currentFile.path : null
  const { updateOfficeRevision } = browser
  React.useEffect(() => {
    if (watchPath) return watchOfficeFile(watchPath, updateOfficeRevision)
  }, [watchPath, updateOfficeRevision])

  const revealWorkspaceFile = React.useEffectEvent((path: string, mode: FilePreviewMode | undefined) => {
    setView("files")
    setPreviewMode(mode ? { path, mode } : undefined)
  })

  // On first open the default directory would supersede a link clicked in
  // chat. Finish that initial navigation before consuming the file request.
  const initializingDirectory = Boolean(initialDirectory && !initializedDirectory && !browser.initialError)
  React.useEffect(() => {
    if (!compact || initializingDirectory) return

    const path = workspaceFiles?.pendingFilePath
    if (!path) {
      return
    }

    const mode = workspaceFiles.pendingPreviewMode ?? undefined
    void openPath(path).then(() => {
      revealWorkspaceFile(path, mode)
    })
  }, [
    compact,
    initializingDirectory,
    openPath,
    workspaceFiles?.fileOpenNonce,
    workspaceFiles?.pendingFilePath,
    workspaceFiles?.pendingPreviewMode,
  ])

  React.useEffect(
    () => () => {
      if (announcementTimerRef.current !== null) {
        window.clearTimeout(announcementTimerRef.current)
      }
    },
    []
  )

  const announce = React.useCallback((message: string) => {
    setAnnouncement(message)
    if (announcementTimerRef.current !== null) {
      window.clearTimeout(announcementTimerRef.current)
    }
    announcementTimerRef.current = window.setTimeout(
      () => setAnnouncement(""),
      2400
    )
  }, [])

  const handleItemSelect = async (path: string, shouldLoadDirectory: boolean) => {
    if (browser.model.items[path]?.type === "file") setPreviewMode(undefined)
    await browser.selectItem(path, shouldLoadDirectory)
  }

  const handleUploadRequest = React.useCallback((directory: string) => {
    uploadDirectoryRef.current = directory
    if (uploadInputRef.current) {
      uploadInputRef.current.value = ""
      uploadInputRef.current.click()
    }
  }, [])

  const handleUploadSelection = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const directory = uploadDirectoryRef.current
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ""

    if (!directory || files.length === 0) {
      return
    }

    try {
      const result = await browser.uploadFiles(directory, files)
      git.refresh()
      if (result.succeeded > 0) {
        announce(
          t("fileBrowser.uploadComplete", { count: result.succeeded })
        )
      }
    } catch (error) {
      announce(error instanceof Error ? error.message : String(error))
    }
  }

  const handleDownload = React.useCallback((item: FileBrowserItem) => {
    if (item.type === "file") {
      startFileDownload(item.path, item.name)
    }
  }, [])

  const recovery = useFileRecovery(browser, panels, active,
    () => { setView("files"); setPreviewMode(undefined) })
  // When both reads finished during the slide, give the active file the
  // first commit. The virtual tree can follow at a lower priority.
  const treeReady = React.useDeferredValue(!browser.initialLoading, false)
  const treePane = (
    <RecoveredTree.Provider value={recovery}>
      <FileGitStatusProvider decorations={gitDecorations}>
        <FileTreePane
          compact={compact}
          activeFilePath={currentFile?.path}
          initialError={browser.initialError}
          initialLoading={browser.initialLoading || !treeReady}
          loadingDirectories={browser.loadingDirectories}
          model={browser.model}
          rootPath={browser.rootPath}
          selectedItemPath={browser.selectedItemPath}
          onDeleteRequest={setDeleteTarget}
          onDownload={handleDownload}
          onItemSelect={handleItemSelect}
          onLocate={browser.locateFile}
          onRefresh={async () => { await browser.refreshLoadedDirectories(); git.refresh() }}
          onRetry={browser.loadInitialDirectory}
          onUpload={handleUploadRequest}
          onVisibleContentOverflow={view === "files" ? panels.fitTreeToNameOverflow : undefined}
        />
      </FileGitStatusProvider>
    </RecoveredTree.Provider>
  )

  const filePreview = (
    <RichFilePreview
      active={previewActive}
      activeFileId={browser.activeFileId}
      compact={compact}
      narrow={narrow}
      onLastFileClose={() => treeToggleRef.current?.focus()}
      renderContent={(content) => (
        <FileBrowserWorkspace
          narrow={narrow}
          active={previewActive && narrowContainer !== undefined}
          treePaneId={treePaneId}
          treePane={treePane}
          panels={panels}
        >
          {content}
        </FileBrowserWorkspace>
      )}
      files={browser.openedFiles}
      mode={requestedMode && browser.activeFileId === requestedMode.path ? requestedMode.mode : undefined}
      onActiveFileChange={(fileId) => {
        setPreviewMode(undefined)
        browser.setActiveFile(fileId)
      }}
      onModeChange={(mode) => {
        if (browser.activeFileId) setPreviewMode({ path: browser.activeFileId, mode })
      }}
      onCloseAll={browser.closeAllFiles}
      onDownload={(file) => startFileDownload(file.path, file.name)}
      onFileSaved={(file) => {
        const cwd = gitCwd ?? getFileBrowserParentPath(file.path)
        if (cwd) dispatchGitUpdated({ cwd, root: git.repository?.root ?? null })
      }}
      onFileClose={browser.closeFile}
    />
  )

  return (
    <div
      ref={pageRef}
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden p-4 pt-0",
        compact ? "gap-0" : "gap-1",
        className
      )}
    >
      <FileAddressBar
        breadcrumb={browser.breadcrumb}
        compact={compact}
        condensed={narrow}
        currentDirectory={browser.currentDirectory}
        git={gitRoot ? { root: gitRoot, active: view === "git", controls: { files: filesWorkspaceId, git: gitWorkspaceId }, onChange: changeView } : undefined}
        model={browser.model}
        treeVisible={panels.treeVisible}
        treePaneId={treePaneId}
        treeToggleRef={treeToggleRef}
        onCreateFolder={setCreateFolderDirectory}
        onGoTo={browser.goToDirectory}
        onTreeVisibilityChange={view === "files" ? panels.setVisibility : undefined}
        onUpload={handleUploadRequest}
      />

      <section
        id={filesWorkspaceId}
        data-file-browser-enter
        aria-label={t("fileBrowser.contentLabel")}
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col overflow-hidden border bg-card text-card-foreground",
          compact ? "rounded-lg" : "rounded-xl",
          view === "files" ? "flex" : "hidden"
        )}
        inert={view !== "files"}
        aria-hidden={view !== "files"}
      >
        {filePreview}
      </section>
      <div id={gitWorkspaceId} className={view === "git" ? "flex min-h-0 flex-1 flex-col" : "hidden"} inert={view !== "git"} aria-hidden={view !== "git"}>
        <FileGitWorkspace key={`${gitCwd}:${changesRequest}`} compact={compact} narrow={narrow} active={active && view === "git"} controller={git}
          onOpenFile={(path) => { void openPath(path).then(() => {
            setView("files")
            setPreviewMode(undefined)
          }) }}
        />
      </div>

      <input
        ref={uploadInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => void handleUploadSelection(event)}
      />
      <CreateFolderDialog
        directory={createFolderDirectory}
        onOpenChange={(open) => {
          if (!open) {
            setCreateFolderDirectory(null)
          }
        }}
        onCreate={async (directory, name) => {
          await browser.makeDirectory(directory, name)
          git.refresh()
          announce(t("fileBrowser.createDialog.complete", { name }))
        }}
      />
      <DeletePathDialog
        item={deleteTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null)
          }
        }}
        onDelete={async (item) => {
          await browser.deleteItem(item)
          git.refresh()
          announce(t("fileBrowser.deleteDialog.complete", { name: item.name }))
        }}
      />
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  )
}
