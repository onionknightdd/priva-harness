import * as React from "react"
import { useTranslation } from "react-i18next"

import {
  canEditOfficeFile,
  canRenderFile,
  canShowAgentAssist,
  canShowFileSource,
  canUseAgentAssist,
  type FilePreviewMode,
  type PreviewFile,
} from "@/features/files/model/file.types"
import {
  PreviewSelectionBridgeProvider,
  type PreviewSelection,
} from "@/features/files/selection"
import { cn } from "@/lib/utils"

import { SourceSelectionActions } from "../selection/source-selection-actions"
import { FileAssistProvider } from "../element-assist/file-assist-provider"
import { FileAssistControls } from "../element-assist/file-assist-controls"
import { downloadTextFile } from "./download-text-file"
import { FilePreviewToolbar } from "./file-preview-toolbar"
import { PreviewRendererBoundary } from "./preview-renderer-boundary"
import { PreviewRequestState } from "./preview-request-state"
import { useDraftSelector, useDraftStore, useFileScope } from "@/features/drafts/draft-context"
import { OfficeEditorHost, OfficeEditorSurface } from "./office-editor-host"
import { useOfficeEditors } from "./office-editor-sessions"
import { HtmlRenderer } from "./renderers/html-renderer"
import { ImageRenderer } from "./renderers/image-renderer"
import { JsonRenderer } from "./renderers/json-renderer"
import { MarkdownRenderer } from "./renderers/markdown-renderer"
import { isCsvSource } from "./renderers/spreadsheet-source"
import { SourcePreview } from "./source-preview"
import { UnsupportedPreview } from "./unsupported-preview"
import type { VideoPosition } from "./renderers/video-renderer"
import type { ModelViewState } from "./model/model-renderer"
import type { OfficeLayer } from "../office-preview/office-view"

const LiveOfficePreview = React.lazy(() => import("../office-preview/live-office-preview").then(module => ({ default: module.LiveOfficePreview })))

const WhiteboardRenderer = React.lazy(() => import("@/features/whiteboard/whiteboard-renderer").then((module) => ({ default: module.WhiteboardRenderer })))

const VideoRenderer = React.lazy(() => import("./renderers/video-renderer"))

const ModelRenderer = React.lazy(() => import("./model/model-renderer").then((module) => ({ default: module.ModelRenderer })))

const DocumentRenderer = React.lazy(() =>
  import("./renderers/document-renderer").then((module) => ({
    default: module.DocumentRenderer,
  }))
)
const PdfRenderer = React.lazy(() =>
  import("./renderers/pdf-renderer").then((module) => ({
    default: module.PdfRenderer,
  }))
)
const PresentationRenderer = React.lazy(() =>
  import("./renderers/presentation-renderer").then((module) => ({
    default: module.PresentationRenderer,
  }))
)
const SpreadsheetRenderer = React.lazy(() =>
  import("./renderers/spreadsheet-renderer").then((module) => ({
    default: module.SpreadsheetRenderer,
  }))
)
function getAvailableMode(
  file: PreviewFile | null,
  preferredMode: FilePreviewMode
): FilePreviewMode | null {
  if (preferredMode === "source" && canShowFileSource(file)) {
    return "source"
  }

  if (preferredMode === "render" && canRenderFile(file)) {
    return "render"
  }

  if (preferredMode === "edit" && canUseAgentAssist(file)) {
    return "edit"
  }

  if (canShowFileSource(file)) {
    return "source"
  }

  return canRenderFile(file) ? "render" : null
}

function RenderedFile({ file, visible, modelViews, videoPositions, pdfToolbar, onBoardContentChange }: {
  file: PreviewFile
  visible: boolean
  videoPositions: Map<string, VideoPosition>
  modelViews: Map<string, ModelViewState>
  pdfToolbar: HTMLDivElement | null
  onBoardContentChange: (file: PreviewFile, content: string) => void
}) {
  const updateBoardContent = React.useCallback((content: string) => onBoardContentChange(file, content), [file, onBoardContentChange])
  if (!file.renderKind) {
    return <UnsupportedPreview hasFile />
  }

  if (file.renderKind === "whiteboard") {
    return <WhiteboardRenderer key={`${file.path}:${file.previewGeneration ?? 0}`} path={file.path} active={visible} onContentChange={updateBoardContent} />
  }

  if (file.renderKind === "model" && file.renderSource) {
    return <ModelRenderer file={file} active={visible} viewStates={modelViews} />
  }

  if (file.renderKind === "markdown" && file.content !== undefined) {
    return <MarkdownRenderer content={file.content} />
  }

  if (file.renderKind === "json" && file.content !== undefined) {
    return <JsonRenderer content={file.content} />
  }

  if (file.renderKind === "html" && file.content !== undefined) {
    return <HtmlRenderer fileId={file.id} content={file.content} fileName={file.name} />
  }

  if (file.renderKind === "video" && file.renderSource) {
    return <VideoRenderer key={file.revision} file={file} source={file.renderSource} active={visible} positions={videoPositions} />
  }

  if (file.renderKind === "image" && file.renderSource) {
    return <ImageRenderer source={file.renderSource} alt={file.name} />
  }

  const source = file.renderSource
  if (source && ["spreadsheet", "document", "presentation"].includes(file.renderKind)) {
    const render = (layer?: OfficeLayer) => {
      const props = { fileId: file.id, source, layer }
      if (file.renderKind === "document") return <DocumentRenderer {...props} />
      if (file.renderKind === "presentation") return <PresentationRenderer {...props} />
      return <SpreadsheetRenderer {...props} fileName={file.name} mediaType={file.mediaType} />
    }
    return canEditOfficeFile(file) && file.revision
      ? <LiveOfficePreview file={file} visible={visible}>{render}</LiveOfficePreview>
      : render()
  }

  if (file.renderKind === "pdf" && file.renderSource) {
    return <PdfRenderer fileId={file.id} source={file.renderSource} toolbarTarget={pdfToolbar} />
  }

  return <UnsupportedPreview hasFile />
}

function FilePreviewPanel({
  active,
  visible,
  videoPositions,
  modelViews,
  pdfToolbar,
  onBoardContentChange,
  file,
  fileTabsId,
  mode,
  onFileSaved,
}: {
  active: boolean
  visible: boolean
  videoPositions: Map<string, VideoPosition>
  modelViews: Map<string, ModelViewState>
  pdfToolbar: HTMLDivElement | null
  onBoardContentChange: (file: PreviewFile, content: string) => void
  file: PreviewFile
  fileTabsId: string
  mode: FilePreviewMode | null
  onFileSaved?: (file: PreviewFile) => void
}) {
  const showEditor = active && mode === "office"
  const showsSource = mode === "source" && file.content !== undefined
  // A DOCX is laid out on the main thread when its renderer mounts. Once shown,
  // its view stays mounted behind the other file tabs so that returning to it
  // does not parse and lay out the whole document again.
  const [documentShown, setDocumentShown] = React.useState(false)
  const keepsDocument = file.renderKind === "document" && !showsSource && mode !== "office"
  const nextDocumentShown = keepsDocument && (active || documentShown)
  if (nextDocumentShown !== documentShown) {
    setDocumentShown(nextDocumentShown)
  }
  const usesInternalScroller =
    showEditor || (file.status !== "loading" &&
    file.status !== "error" &&
    (mode === "edit" ||
      (mode === "render" &&
        [
          "document",
          "html",
          "pdf",
          "presentation",
          "spreadsheet",
          "model",
          "video",
          "whiteboard",
        ].includes(file.renderKind ?? ""))))

  return (
    <div
      id={`${fileTabsId}-panel-${encodeURIComponent(file.id)}`}
      role="tabpanel"
      aria-labelledby={`${fileTabsId}-tab-${encodeURIComponent(file.id)}`}
      hidden={!active}
      tabIndex={active ? 0 : -1}
      className={cn(
        "min-h-0 flex-1 overscroll-contain outline-none",
        !active && "hidden",
        usesInternalScroller ? "overflow-hidden" : "overflow-auto"
      )}
    >
      <div
        className={cn(
          "relative min-h-full bg-card",
          usesInternalScroller && "h-full"
        )}
      >
        {showEditor ? (
          <OfficeEditorSurface file={file} active={visible} onSaved={onFileSaved} />
        ) : file.status === "loading" ? (
          <PreviewRequestState loading />
        ) : file.status === "error" ? (
          <PreviewRequestState error={file.error} reason={file.previewError} />
        ) : !active && !documentShown ? null : mode === "source" && file.content !== undefined ? (
          !canShowAgentAssist(file) && !isCsvSource(file.name, file.mediaType) ? (
            <SourceSelectionActions filePath={file.path} content={file.content}>
              <SourcePreview content={file.content} fileName={file.name} />
            </SourceSelectionActions>
          ) : (
            <SourcePreview content={file.content} fileName={file.name} />
          )
        ) : (
          <PreviewRendererBoundary
            key={`${file.id}:${file.renderSource ?? "inline"}`}
          >
            <React.Suspense fallback={<PreviewRequestState loading />}>
              <RenderedFile file={file} visible={visible} modelViews={modelViews} videoPositions={videoPositions} pdfToolbar={pdfToolbar} onBoardContentChange={onBoardContentChange} />
            </React.Suspense>
          </PreviewRendererBoundary>
        )}
      </div>
    </div>
  )
}

function FilePreviewContent({
  active = true,
  activeFileId,
  className,
  compact = false,
  narrow = false,
  renderContent = (content) => content,
  files: incomingFiles,
  mode,
  onActiveFileChange,
  onCloseAll,
  onFileClose,
  onDownload,
  onLastFileClose,
  onModeChange,
  onSelectionChange,
  onFileSaved,
}: {
  active?: boolean
  activeFileId: string | null
  className?: string
  compact?: boolean
  narrow?: boolean
  renderContent?: (content: React.ReactNode) => React.ReactNode
  files: PreviewFile[]
  mode?: FilePreviewMode
  onActiveFileChange: (fileId: string) => void
  onCloseAll: () => void
  onFileClose: (fileId: string) => void
  onDownload?: (file: PreviewFile) => void
  onLastFileClose?: () => void
  onModeChange?: (mode: FilePreviewMode) => void
  onSelectionChange?: (selection: PreviewSelection | null) => void
  onFileSaved?: (file: PreviewFile) => void
}) {
  const { t } = useTranslation()
  const fileTabsId = React.useId()
  const [pdfToolbar, setPdfToolbar] = React.useState<HTMLDivElement | null>(null)
  const [boardContents, setBoardContents] = React.useState<Record<string, { revision?: string; generation?: number; content: string }>>({})
  const onBoardContentChange = React.useCallback((file: PreviewFile, content: string) => {
    setBoardContents((current) => current[file.path]?.content === content && current[file.path]?.revision === file.revision && current[file.path]?.generation === file.previewGeneration
      ? current : { ...current, [file.path]: { revision: file.revision, generation: file.previewGeneration, content } })
  }, [])
  React.useEffect(() => {
    const openPaths = new Set(incomingFiles.map((file) => file.path))
    setBoardContents((current) => Object.keys(current).every((path) => openPaths.has(path))
      ? current : Object.fromEntries(Object.entries(current).filter(([path]) => openPaths.has(path))))
  }, [incomingFiles])
  const files = incomingFiles.map((file) => {
    const board = boardContents[file.path]
    return file.renderKind === "whiteboard" && board && board.revision === file.revision && board.generation === file.previewGeneration
      ? { ...file, content: board.content } : file
  })
  const videoPositions = React.useRef(new Map<string, VideoPosition>())
  const modelViews = React.useRef(new Map<string, ModelViewState>())
  React.useEffect(() => {
    const open = new Set(files.map((file) => file.id))
    for (const id of videoPositions.current.keys()) if (!open.has(id)) videoPositions.current.delete(id)
    for (const id of modelViews.current.keys()) if (!open.has(id)) modelViews.current.delete(id)
  }, [files])
  const [internalMode, setInternalMode] =
    React.useState<FilePreviewMode>("source")
  const { dirtyPaths, discard } = useOfficeEditors()
  const scope = useFileScope()
  const store = useDraftStore()
  const savedOffices = useDraftSelector(items => JSON.stringify(items.filter(d => d.scope === scope && d.kind === "office").map(d => d.path)))
  const savedPaths = React.useMemo(() => new Set<string>(JSON.parse(savedOffices)), [savedOffices])
  const modified = (file: PreviewFile) => dirtyPaths.has(file.path) || savedPaths.has(file.path)
  const dirtyIds = files.filter(modified).map((file) => file.id)
  // Opening the editor is a per-file choice. The existing preview modes keep
  // their shared preference when moving between tabs or opening another file.
  const [officeModes, setOfficeModes] = React.useState<Map<string, FilePreviewMode>>(() => new Map())
  React.useEffect(() => {
    const openIds = new Set(incomingFiles.map((file) => file.id))
    setOfficeModes((current) => {
      if ([...current.keys()].every((id) => openIds.has(id))) return current
      return new Map([...current].filter(([id]) => openIds.has(id)))
    })
  }, [incomingFiles])
  const fileMode = (file: PreviewFile | null) => {
    if (!file) return null
    let preferred = officeModes.get(file.id)
    if (file.id === activeFileId && mode) preferred = mode
    if (!preferred && modified(file)) preferred = "office"
    if (!preferred) preferred = store?.find({ scope, kind: "annotations", path: file.path })?.mode ?? internalMode
    if (preferred === "office" && (canEditOfficeFile(file) || dirtyPaths.has(file.path))) return "office"
    return getAvailableMode(file, preferred)
  }
  const activeFile =
    files.find((file) => file.id === activeFileId) ?? null
  const activeMode = fileMode(activeFile)
  React.useEffect(() => {
    if (activeFile && activeMode === "office" && !officeModes.has(activeFile.id)) {
      // A recovered draft stays in its editor after Save clears its dirty flag.
      setOfficeModes((current) => new Map(current).set(activeFile.id, "office"))
    }
  }, [activeFile, activeMode, officeModes])
  const sourceAvailable = canShowFileSource(activeFile)
  const renderAvailable = canRenderFile(activeFile)
  const editAvailable = canUseAgentAssist(activeFile)

  const handleModeChange = (nextMode: FilePreviewMode) => {
    if (activeFile && (canEditOfficeFile(activeFile) || dirtyPaths.has(activeFile.path))) {
      setOfficeModes((current) => new Map(current).set(activeFile.id, nextMode))
    }
    if (nextMode !== "office") setInternalMode(nextMode)
    onModeChange?.(nextMode)
  }

  const handleDownload = (file: PreviewFile) => {
    if (onDownload) {
      onDownload(file)
      return
    }

    if (file.content !== undefined) {
      downloadTextFile(
        file.name,
        file.content,
        file.mediaType || "text/plain"
      )
    }
  }

  return (
    <section
      aria-label={t("filePreview.label")}
      className={cn(
        "rich-file-preview relative flex min-h-0 min-w-0 flex-1 flex-col bg-card text-card-foreground",
        className
      )}
    >
      <FileAssistProvider active={active} activeFile={activeFile} files={files} mode={activeMode}>
      <PreviewSelectionBridgeProvider
        activeFile={activeFile}
        onSelectionChange={onSelectionChange}
        scopeKey={`${activeFile?.id ?? "none"}:${activeMode ?? "none"}`}
      >
        <FilePreviewToolbar
          activeFile={activeFile}
          compact={compact}
          editAvailable={editAvailable}
          officeAvailable={canEditOfficeFile(activeFile) || Boolean(activeFile && dirtyPaths.has(activeFile.path))}
          dirtyIds={dirtyIds}
          narrow={narrow}
          pdfToolbarRef={setPdfToolbar}
          onActiveFileChange={onActiveFileChange}
          fileTabsId={fileTabsId}
          files={files}
          mode={activeMode}
          onCloseAll={(keep) => {
            if (!keep) discard(files.filter(modified).map((file) => file.path))
            onCloseAll()
          }}
          onFileClose={(fileId, keep) => {
            const file = files.find((entry) => entry.id === fileId)
            if (!keep && file && modified(file)) discard([file.path])
            onFileClose(fileId)
          }}
          onDownload={handleDownload}
          onLastFileClose={onLastFileClose}
          onModeChange={handleModeChange}
          renderAvailable={renderAvailable}
          sourceAvailable={sourceAvailable}
        />

        {renderContent(
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {files.length > 0 ? (
              files.map((file) => file.id !== activeFileId && file.status === "loading" ? null : (
                <FilePreviewPanel
                  key={file.id}
                  pdfToolbar={pdfToolbar}
                  active={file.id === activeFileId}
                  visible={active && file.id === activeFileId}
                  videoPositions={videoPositions.current}
                  modelViews={modelViews.current}
                  onBoardContentChange={onBoardContentChange}
                  file={file}
                  fileTabsId={fileTabsId}
                  mode={fileMode(file)}
                  onFileSaved={onFileSaved}
                />
              ))
            ) : (
              <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
                <UnsupportedPreview hasFile={false} />
              </div>
            )}
            <FileAssistControls onExit={() => handleModeChange("render")} />
          </div>
        )}
      </PreviewSelectionBridgeProvider>
      </FileAssistProvider>
    </section>
  )
}

export function RichFilePreview(props: React.ComponentProps<typeof FilePreviewContent>) {
  return <OfficeEditorHost><FilePreviewContent {...props} /></OfficeEditorHost>
}
