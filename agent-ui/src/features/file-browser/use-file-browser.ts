import * as React from "react"

import type { PreviewFile } from "@/features/files"
import { canEditOfficeFile } from "@/features/files/model/file.types"
import type { OfficeRevision } from "./office-file-watch"
import { useUploadQueue } from "@/features/uploads/upload-queue-context"

import {
  createDirectory,
  deletePath as requestPathDeletion,
  listDirectory,
  previewFile,
  type FileSystemDirectory,
} from "@/lib/api/sandbox-files"
import {
  emptyFileBrowserModel,
  getFileBrowserBreadcrumb,
  getFileBrowserParentPath,
  getFileBrowserPathName,
  isSameOrDescendantPath,
  mergeDirectoryListing,
  previewResponseToFile,
  removeFileBrowserPath,
  revealFileBrowserDirectory,
  type FileBrowserItem,
  type FileBrowserModel,
} from "./file-browser-data"

const INITIAL_DIRECTORY_REQUEST = "__initial_directory_request__"

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function pendingTab(path: string, name: string): PreviewFile {
  return { id: path, path, name, mediaType: "application/octet-stream", status: "loading" }
}

export function useFileBrowser() {
  const { enqueueFiles } = useUploadQueue()
  const [model, setModel] = React.useState<FileBrowserModel>(
    emptyFileBrowserModel
  )
  const modelRef = React.useRef(model)
  const [rootPath, setRootPath] = React.useState<string | null>(null)
  const workspaceRootRef = React.useRef<string | null>(null)
  const [selectedItemPath, setSelectedItemPath] = React.useState<
    string | null
  >(null)
  const [openedFiles, setOpenedFiles] = React.useState<PreviewFile[]>([])
  const openedFilesRef = React.useRef(openedFiles)
  React.useLayoutEffect(() => { openedFilesRef.current = openedFiles }, [openedFiles])
  const [activeFileId, setActiveFileId] = React.useState<string | null>(null)
  const [loadingDirectories, setLoadingDirectories] = React.useState(
    () => new Set<string>()
  )
  const [initialError, setInitialError] = React.useState<string | null>(null)
  const [initialLoading, setInitialLoading] = React.useState(true)
  const directoryRequestsRef = React.useRef(
    new Map<string, Promise<FileSystemDirectory>>()
  )
  const directoryGenerationRef = React.useRef(new Map<string, number>())
  const previewRequestsRef = React.useRef(new Map<string, Promise<void>>())
  const navigationGenerationRef = React.useRef(0)

  const updateModel = React.useCallback(
    (updater: (currentModel: FileBrowserModel) => FileBrowserModel) => {
      setModel((currentModel) => {
        const nextModel = updater(currentModel)
        modelRef.current = nextModel
        return nextModel
      })
    },
    []
  )

  const loadDirectory = React.useCallback(
    (
      requestedPath?: string,
      attachedPath?: string,
      options: { force?: boolean } = {}
    ) => {
      const requestPath = requestedPath ?? INITIAL_DIRECTORY_REQUEST
      const modelPath = attachedPath ?? requestedPath ?? ""
      const requestKey = `${requestPath}\u0000${modelPath}`

      if (options.force) {
        directoryGenerationRef.current.set(
          requestKey,
          (directoryGenerationRef.current.get(requestKey) ?? 0) + 1
        )
      } else {
        const pendingRequest = directoryRequestsRef.current.get(requestKey)
        if (pendingRequest) {
          return pendingRequest
        }
      }

      const generation = directoryGenerationRef.current.get(requestKey) ?? 0

      setLoadingDirectories((currentPaths) => {
        const nextPaths = new Set(currentPaths)
        nextPaths.add(modelPath || INITIAL_DIRECTORY_REQUEST)
        return nextPaths
      })

      const request = listDirectory(requestedPath)
        .then((directory) => {
          if (
            (directoryGenerationRef.current.get(requestKey) ?? 0) !==
            generation
          ) {
            return directory
          }

          workspaceRootRef.current = directory.root
          setRootPath(directory.root)
          updateModel((currentModel) =>
            mergeDirectoryListing(
              currentModel,
              directory,
              attachedPath ?? directory.path
            )
          )
          return directory
        })
        .finally(() => {
          if (directoryRequestsRef.current.get(requestKey) !== request) {
            return
          }

          directoryRequestsRef.current.delete(requestKey)
          setLoadingDirectories((currentPaths) => {
            const nextPaths = new Set(currentPaths)
            nextPaths.delete(modelPath || INITIAL_DIRECTORY_REQUEST)
            return nextPaths
          })
        })

      directoryRequestsRef.current.set(requestKey, request)
      return request
    },
    [updateModel]
  )

  const loadInitialDirectory = React.useCallback(() => {
    setInitialLoading(true)
    setInitialError(null)

    return loadDirectory()
      .then((directory) => {
        setSelectedItemPath((current) => current ?? directory.path)
      })
      .catch((error: unknown) => {
        setInitialError(errorMessage(error))
      })
      .finally(() => setInitialLoading(false))
  }, [loadDirectory])

  React.useEffect(() => {
    void loadInitialDirectory()
  }, [loadInitialDirectory])

  const requestPreview = React.useCallback((path: string) => {
    const pendingRequest = previewRequestsRef.current.get(path)
    if (pendingRequest) {
      return pendingRequest
    }

    const openedRevision = openedFilesRef.current.find(file => file.id === path)?.revision
    // The preview may beat the first directory listing. Wait for the shared
    // root before computing editor permissions, without serializing the I/O.
    const root = workspaceRootRef.current ?? loadDirectory().then(directory => directory.root)
    const request = Promise.all([previewFile(path), root])
      .then(([preview, workspaceRoot]) => {
        const nextFile = previewResponseToFile(preview, workspaceRoot)
        setOpenedFiles((currentFiles) =>
          currentFiles.map((file) => {
            if (file.id !== path) return file
            if (canEditOfficeFile(file)) {
              // Never undo a newer socket snapshot, or replace the annotation
              // scope with text from a partially written file.
              if (file.revision !== openedRevision || nextFile.path !== file.path || nextFile.readOnly) return file
              return { ...file, size: nextFile.size, revision: nextFile.revision }
            }
            return { ...nextFile, previewGeneration: (file.previewGeneration ?? 0) + 1 }
          })
        )
      })
      .catch((error: unknown) => {
        setOpenedFiles((currentFiles) =>
          currentFiles.map((file) =>
            file.id === path && !canEditOfficeFile(file)
              ? {
                  ...file,
                  status: "error",
                  error: errorMessage(error),
                }
              : file
          )
        )
      })
      .finally(() => previewRequestsRef.current.delete(path))

    previewRequestsRef.current.set(path, request)
    return request
  }, [loadDirectory])

  const openFile = React.useCallback((
    item: FileBrowserItem,
    activate = true
  ) => {
    if (activate) {
      navigationGenerationRef.current += 1
      setSelectedItemPath(item.path)
      setActiveFileId(item.path)
    }

    setOpenedFiles((currentFiles) => {
      const existingFile = currentFiles.find((file) => file.id === item.path)
      if (existingFile?.status !== "error") {
        return existingFile ? currentFiles : [...currentFiles, pendingTab(item.path, item.name)]
      }

      return currentFiles.map((file) =>
        file.id === item.path
          ? { ...file, status: "loading", error: undefined, previewError: undefined }
          : file
      )
    })

    return requestPreview(item.path)
  }, [requestPreview])

  // A restored tab needs its identity and label immediately. Defer reading
  // its contents until activation, including activation by closing a neighbor.
  const restoreTabs = React.useCallback((paths: string[], selected: string) => {
    navigationGenerationRef.current++
    setOpenedFiles(current => {
      const open = new Set(current.map(file => file.path))
      const added = paths.filter(path => !open.has(path)).map(path => pendingTab(path, getFileBrowserPathName(path)))
      return added.length ? [...current, ...added] : current
    })
    setSelectedItemPath(selected)
    setActiveFileId(selected)
    const current = openedFilesRef.current.find(file => file.id === selected)
    if (!current || current.status === "loading") void requestPreview(selected)
  }, [requestPreview])
  const waiting = openedFiles.find(file => file.id === activeFileId)?.status === "loading"
  React.useEffect(() => {
    if (activeFileId && waiting && !previewRequestsRef.current.has(activeFileId)) void requestPreview(activeFileId)
  }, [activeFileId, waiting, requestPreview])

  const restoreFolders = React.useCallback(async (paths: string[]) => {
    const root = workspaceRootRef.current
    if (!root) return
    const folders = new Set<string>()
    for (const path of paths) {
      for (const entry of getFileBrowserBreadcrumb(path, root)) {
        if (!Object.hasOwn(modelRef.current.childrenByPath, entry.path)) folders.add(entry.path)
      }
    }
    // Limit concurrent listings. Large trees must leave connections available
    // for the active preview, annotation body and its rendering resources.
    const queue = folders.values()
    const load = async () => {
      for (const path of queue) await loadDirectory(path)
    }
    await Promise.all(Array.from({ length: Math.min(2, folders.size) }, load))
  }, [loadDirectory])

  const openPath = React.useCallback(
    async (path: string) => {
      const navigation = ++navigationGenerationRef.current
      const parentPath = getFileBrowserParentPath(path)
      if (parentPath) {
        const workspaceRoot = workspaceRootRef.current ?? await loadDirectory()
          .then((directory) => directory.root)
          .catch(() => null)
        // A message can preview a file outside the workspace without loading
        // that file's parent directory into the bounded file tree.
        if (workspaceRoot && isSameOrDescendantPath(parentPath, workspaceRoot)) {
          await loadDirectory(parentPath, parentPath).catch(() => undefined)
        }
      }

      if (navigationGenerationRef.current !== navigation) return
      return openFile({
        path,
        name: getFileBrowserPathName(path),
        type: "file",
        size: null,
        modifiedAt: null,
        permissions: null,
        parentPath,
      })
    },
    [loadDirectory, openFile]
  )

  const selectItem = React.useCallback(
    async (path: string, shouldLoadDirectory = true) => {
      const item = modelRef.current.items[path]
      if (!item) {
        return
      }

      navigationGenerationRef.current += 1
      setSelectedItemPath(path)
      if (item.type === "file") {
        await openFile(item)
        return
      }

      if (
        !shouldLoadDirectory ||
        Object.hasOwn(modelRef.current.childrenByPath, path)
      ) {
        return
      }

      await loadDirectory(path, path)
    },
    [loadDirectory, openFile]
  )

  const goToDirectory = React.useCallback(
    async (path: string) => {
      const navigation = ++navigationGenerationRef.current
      try {
        const directory = await loadDirectory(path)
        if (navigationGenerationRef.current !== navigation) return false
        updateModel((current) => revealFileBrowserDirectory(current, directory.path, directory.root))
        const ancestors = getFileBrowserBreadcrumb(directory.path, directory.root).slice(0, -1)
        await Promise.all(ancestors.map((entry) => loadDirectory(entry.path)))
        if (navigationGenerationRef.current !== navigation) return false
        setSelectedItemPath(directory.path)
        return true
      } catch {
        return false
      }
    },
    [loadDirectory, updateModel]
  )

  const refreshDirectory = React.useCallback(
    async (path: string) => {
      await loadDirectory(path, path, { force: true })
    },
    [loadDirectory]
  )

  const refreshLoadedDirectories = React.useCallback(async () => {
    const loadedPaths = Object.keys(modelRef.current.childrenByPath).filter(
      (path) => path !== "__file_browser_root__"
    )

    await Promise.all(
      loadedPaths.map((path) => loadDirectory(path, path, { force: true }))
    )
  }, [loadDirectory])

  const refreshOpenedFiles = React.useCallback(async () => {
    await Promise.all(openedFilesRef.current.map(async (file) => {
      // A revision stream follows Office saves independently of Git. A generic
      // preview during an in-place write could replace a good view with an error.
      if (file.status === "loading" && !previewRequestsRef.current.has(file.path)) return
      if (canEditOfficeFile(file) && !file.watchError) return
      // A preview started before checkout may still be reading the old file.
      // Let it finish, then read the current working tree without activating tabs.
      await previewRequestsRef.current.get(file.path)
      // A user can close this tab while its previous preview is still pending.
      if (!openedFilesRef.current.some((current) => current.id === file.id)) return
      await openFile({
        path: file.path,
        name: file.name,
        type: "file",
        size: null,
        modifiedAt: null,
        permissions: null,
        parentPath: getFileBrowserParentPath(file.path),
      }, false)
    }))
  }, [openFile])

  const updateOfficeRevision = React.useCallback((path: string, change: OfficeRevision) => {
    setOpenedFiles(files => {
      const file = files.find(entry => entry.path === path)
      if (!file || !canEditOfficeFile(file) ||
          (file.revision === change.revision && file.size === change.size && !file.watchError) ||
          (file.watchError && change.watchError)) return files
      return files.map(entry => entry === file ? { ...entry, ...change } : entry)
    })
  }, [])

  const makeDirectory = React.useCallback(
    async (directory: string, name: string) => {
      const createdDirectory = await createDirectory(directory, name)
      await refreshDirectory(directory)
      return createdDirectory
    },
    [refreshDirectory]
  )

  const uploadFiles = React.useCallback(
    async (directory: string, files: File[]) => {
      const batch = enqueueFiles(directory, files)
      const result = await batch.completion

      if (result.succeeded > 0) {
        await refreshDirectory(directory)
      }

      return result
    },
    [enqueueFiles, refreshDirectory]
  )

  const deleteItem = React.useCallback(
    async (item: FileBrowserItem) => {
      const parentPath = item.parentPath ?? getFileBrowserParentPath(item.path)

      await requestPathDeletion(item.path)
      updateModel((currentModel) =>
        removeFileBrowserPath(currentModel, item.path)
      )
      const survivesDeletion = (file: PreviewFile) => !isSameOrDescendantPath(file.path, item.path)
      const remaining = openedFilesRef.current.filter(survivesDeletion)
      setOpenedFiles((currentFiles) => currentFiles.filter(survivesDeletion))
      setActiveFileId((currentFileId) =>
        currentFileId && isSameOrDescendantPath(currentFileId, item.path)
          ? remaining.at(-1)?.id ?? null
          : currentFileId
      )

      const rootWasDeleted = Boolean(
        rootPath && isSameOrDescendantPath(rootPath, item.path)
      )
      const selectionWasDeleted = Boolean(
        selectedItemPath &&
          isSameOrDescendantPath(selectedItemPath, item.path)
      )

      if (rootWasDeleted) {
        await loadInitialDirectory()
      } else if (parentPath && modelRef.current.childrenByPath[parentPath]) {
        await refreshDirectory(parentPath)
      }

      if (selectionWasDeleted && !rootWasDeleted) {
        setSelectedItemPath(parentPath ?? rootPath)
      }
    },
    [
      loadInitialDirectory,
      refreshDirectory,
      rootPath,
      selectedItemPath,
      updateModel,
    ]
  )

  const setActiveFile = React.useCallback((fileId: string) => {
    navigationGenerationRef.current += 1
    setActiveFileId(fileId)
    setSelectedItemPath(fileId)
  }, [])

  const locateFile = React.useCallback(async (path: string) => {
    const root = workspaceRootRef.current
    if (!root || !isSameOrDescendantPath(path, root)) return false
    const navigation = ++navigationGenerationRef.current
    const chain = getFileBrowserBreadcrumb(path, root, "file")
    if (chain.length < 2) return false
    // Chat links can have a loaded parent with no connection to the root yet.
    // Only list missing links. Locating never opens or refreshes the preview.
    for (let index = 0; index < chain.length - 1; index++) {
      const directory = chain[index].path
      const child = chain[index + 1].path
      if (modelRef.current.childrenByPath[directory]?.includes(child)) continue
      const listing = await loadDirectory(directory)
      if (navigation !== navigationGenerationRef.current ||
          !listing.entries.some((entry) => entry.path === child)) return false
    }
    setSelectedItemPath(path)
    return true
  }, [loadDirectory])

  const selectedItem = selectedItemPath ? model.items[selectedItemPath] ?? null : null
  const currentDirectory = selectedItem?.type === "folder"
    ? selectedItem.path
    : selectedItem?.parentPath ?? (selectedItemPath && selectedItemPath === activeFileId ? getFileBrowserParentPath(selectedItemPath) : null) ?? rootPath
  const breadcrumb = rootPath
    ? getFileBrowserBreadcrumb(currentDirectory ?? rootPath, rootPath)
    : []

  const closeFile = React.useCallback((fileId: string) => {
    const index = openedFiles.findIndex((file) => file.id === fileId)
    if (index < 0) return
    setOpenedFiles((files) => files.filter((file) => file.id !== fileId))
    if (activeFileId === fileId) {
      navigationGenerationRef.current += 1
      const adjacent = openedFiles[index + 1] ?? openedFiles[index - 1]
      setActiveFileId(adjacent?.id ?? null)
      setSelectedItemPath(adjacent?.id ?? currentDirectory)
    }
  }, [activeFileId, currentDirectory, openedFiles])

  const closeAllFiles = React.useCallback(() => {
    navigationGenerationRef.current += 1
    setOpenedFiles([])
    setActiveFileId(null)
    setSelectedItemPath(currentDirectory)
  }, [currentDirectory])

  return {
    activeFileId,
    breadcrumb,
    closeAllFiles,
    closeFile,
    currentDirectory,
    deleteItem,
    goToDirectory,
    initialError,
    initialLoading,
    loadInitialDirectory,
    loadingDirectories,
    makeDirectory,
    locateFile,
    model,
    openedFiles,
    openFile,
    openPath,
    refreshDirectory,
    refreshLoadedDirectories,
    refreshOpenedFiles,
    restoreFolders,
    restoreTabs,
    updateOfficeRevision,
    rootPath,
    selectItem,
    selectedItem,
    selectedItemPath,
    setActiveFile,
    uploadFiles,
  }
}
