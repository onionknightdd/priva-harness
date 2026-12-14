import * as React from "react"
import { useTranslation } from "react-i18next"

import { Tabs } from "@/components/motion/tabs"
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
import { OfficeEditorHost, OfficeEditorSurface } from "./office-editor-host"
import { useOfficeEditors } from "./office-editor-sessions"
import { HtmlRenderer } from "./renderers/html-renderer"
import { ImageRenderer } from "./renderers/image-renderer"
import { JsonRenderer } from "./renderers/json-renderer"
import { MarkdownRenderer } from "./renderers/markdown-renderer"
import { isCsvSource } from "./renderers/spreadsheet-source"
import { SourcePreview } from "./source-preview"
import { UnsupportedPreview } from "./unsupported-preview"
import type { ModelViewState } from "./model/model-renderer"
import { playEnter } from "@/lib/motion-effects"
import type { OfficeLayer } from "../office-preview/office-view"

const LiveOfficePreview = React.lazy(() => import("../office-preview/live-office-preview").then(module => ({ default: module.LiveOfficePreview })))

const WhiteboardRenderer = React.lazy(() => import("@/features/whiteboard/whiteboard-renderer").then((module) => ({ default: module.WhiteboardRenderer })))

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

function RenderedFile({ file, visible, modelViews, onBoardContentChange }: { file: PreviewFile; visible: boolean; modelViews: Map<string, ModelViewState>; onBoardContentChange: (file: PreviewFile, content: string) => void }) {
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
    return <PdfRenderer fileId={file.id} source={file.renderSource} />
  }

  return <UnsupportedPreview hasFile />
}

function FilePreviewPanel({
  active,
  visible,
  modelViews,
  onBoardContentChange,
  file,
  fileTabsId,
  mode,
  onFileSaved,
}: {
  active: boolean
  visible: boolean
  modelViews: Map<string, ModelViewState>
  onBoardContentChange: (file: PreviewFile, content: string) => void
  file: PreviewFile
  fileTabsId: string
  mode: FilePreviewMode | null
  onFileSaved?: (file: PreviewFile) => void
}) {
  const contentRef = React.useRef<HTMLDivElement>(null)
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
          "whiteboard",
        ].includes(file.renderKind ?? ""))))

  React.useLayoutEffect(() => {
    // An entering iframe can receive the first click on its host while it
    // is translating, before the document inside can pick the target.
    if (!active || (mode === "edit" && file.renderKind === "html")) {
      return
    }

    return playEnter(contentRef.current, { y: 5 })
  }, [active, file.id, file.renderKind, mode])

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
        ref={contentRef}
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
              <RenderedFile file={file} visible={visible} modelViews={modelViews} onBoardContentChange={onBoardContentChange} />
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
  expanded = false,
  files: incomingFiles,
  mode,
  onActiveFileChange,
  onCloseAll,
  onFileClose,
  onDownload,
  onExpandedChange,
  onModeChange,
  onSelectionChange,
  onFileSaved,
}: {
  active?: boolean
  activeFileId: string | null
  className?: string
  compact?: boolean
  expanded?: boolean
  files: PreviewFile[]
  mode?: FilePreviewMode
  onActiveFileChange: (fileId: string) => void
  onCloseAll: () => void
  onFileClose: (fileId: string) => void
  onDownload?: (file: PreviewFile) => void
  onExpandedChange?: (expanded: boolean) => void
  onModeChange?: (mode: FilePreviewMode) => void
  onSelectionChange?: (selection: PreviewSelection | null) => void
  onFileSaved?: (file: PreviewFile) => void
}) {
  const { t } = useTranslation()
  const fileTabsId = React.useId()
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
  const modelViews = React.useRef(new Map<string, ModelViewState>())
  React.useEffect(() => {
    const open = new Set(files.map((file) => file.id))
    for (const id of modelViews.current.keys()) if (!open.has(id)) modelViews.current.delete(id)
  }, [files])
  const [internalMode, setInternalMode] =
    React.useState<FilePreviewMode>("source")
  const { dirtyPaths, discard } = useOfficeEditors()
  const dirtyIds = files.filter((file) => dirtyPaths.has(file.path)).map((file) => file.id)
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
    if (!preferred) preferred = dirtyPaths.has(file.path) ? "office" : internalMode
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
  const agentAssistVisible = canShowAgentAssist(activeFile)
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
        <Tabs
          variant="underline"
          value={activeFileId ?? ""}
          onValueChange={(fileId) => {
            if (files.some((file) => file.id === fileId)) {
              onActiveFileChange(fileId)
            }
          }}
          className="flex min-h-0 flex-1 flex-col gap-0"
        >
          <FilePreviewToolbar
            activeFile={activeFile}
            agentAssistVisible={agentAssistVisible}
            compact={compact}
            editAvailable={editAvailable}
            officeAvailable={canEditOfficeFile(activeFile) || Boolean(activeFile && dirtyPaths.has(activeFile.path))}
            dirtyIds={dirtyIds}
            expanded={expanded}
            fileTabsId={fileTabsId}
            files={files}
            mode={activeMode}
            onCloseAll={() => {
              discard(files.filter((file) => dirtyPaths.has(file.path)).map((file) => file.path))
              onCloseAll()
            }}
            onFileClose={(fileId) => {
              const file = files.find((entry) => entry.id === fileId)
              if (file && dirtyPaths.has(file.path)) discard([file.path])
              onFileClose(fileId)
            }}
            onDownload={handleDownload}
            onExpandedChange={onExpandedChange}
            onModeChange={handleModeChange}
            renderAvailable={renderAvailable}
            sourceAvailable={sourceAvailable}
          />

          {files.length > 0 ? (
            files.map((file) => (
              <FilePreviewPanel
                key={file.id}
                active={file.id === activeFileId}
                visible={active && file.id === activeFileId}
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
        </Tabs>
        <FileAssistControls onExit={() => handleModeChange("render")} />
      </PreviewSelectionBridgeProvider>
      </FileAssistProvider>
    </section>
  )
}

export function RichFilePreview(props: React.ComponentProps<typeof FilePreviewContent>) {
  return <OfficeEditorHost><FilePreviewContent {...props} /></OfficeEditorHost>
}
