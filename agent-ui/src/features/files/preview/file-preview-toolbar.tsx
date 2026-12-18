import * as React from "react"
import {
  CheckIcon,
  CopyIcon,
  ChevronDownIcon,
  DownloadIcon,
  EllipsisIcon,
  XIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { Tabs, TabsList, TabsTrigger } from "@/components/motion/tabs"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { TooltipHint } from "@/components/ui/tooltip"
import { FileTypeIcon } from "@/features/file-browser/components/file-type-icon"
import type {
  FilePreviewMode,
  PreviewFile,
} from "@/features/files/model/file.types"
import { writeClipboardText } from "@/lib/clipboard"
import { SPRING_LAYOUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import { DraftBadge, DraftTokens } from "@/features/drafts/drafts"
import { downloadDraft } from "@/features/drafts/download-draft"
import { useDraftCounts, useDraftStore, useFileScope } from "@/features/drafts/draft-context"
import { FileAssistToggle } from "../element-assist/file-assist-controls"

function FileDraftTokens({ file, dirty }: { file: PreviewFile; dirty: boolean }) {
  const counts = useDraftCounts(useFileScope(), file.path, dirty)
  return <DraftTokens {...counts} />
}

function FileTabHint({ file, dirty, children }: { file: PreviewFile; dirty: boolean; children: React.ReactElement }) {
  return (
    <TooltipHint
      contentClassName="border bg-popover text-popover-foreground shadow-md **:data-[slot=tooltip-arrow]:bg-popover"
      content={
        <span className="flex min-w-0 flex-col items-start gap-1.5">
          {file.path}
          <FileDraftTokens file={file} dirty={dirty} />
        </span>
      }
    >
      {children}
    </TooltipHint>
  )
}

function FileLabel({ file, dirty, parent }: { file: PreviewFile; dirty: boolean; parent?: string }) {
  const { notes, edits } = useDraftCounts(useFileScope(), file.path, dirty)
  const dot = file.name.lastIndexOf(".")
  const split = dot > 0 && file.name.length - dot <= 12 ? dot : file.name.length
  return (
    <>
      <FileTypeIcon name={file.name} path={file.path} />
      <span className="flex min-w-0">
        <span className="truncate">{file.name.slice(0, split)}</span>
        <span className="shrink-0">{file.name.slice(split)}</span>
      </span>
      {parent && <span className="max-w-20 truncate text-muted-foreground">{parent}</span>}
      {notes + edits > 0 && <DraftBadge count={notes + edits} />}
    </>
  )
}

export function FilePreviewToolbar({
  activeFile,
  compact = false,
  narrow,
  pdfToolbarRef,
  fileTabsId,
  files,
  mode,
  onCloseAll,
  onFileClose,
  onDownload,
  onActiveFileChange,
  onLastFileClose,
  onModeChange,
  renderAvailable,
  sourceAvailable,
  editAvailable,
  officeAvailable,
  dirtyIds,
}: {
  activeFile: PreviewFile | null
  compact?: boolean
  narrow: boolean
  pdfToolbarRef?: React.Ref<HTMLDivElement>
  fileTabsId: string
  files: PreviewFile[]
  mode: FilePreviewMode | null
  onCloseAll: (keep?: boolean) => void
  onFileClose: (fileId: string, keep?: boolean) => void
  onDownload: (file: PreviewFile) => void
  onActiveFileChange: (fileId: string) => void
  onLastFileClose?: () => void
  onModeChange: (mode: FilePreviewMode) => void
  renderAvailable: boolean
  sourceAvailable: boolean
  editAvailable: boolean
  officeAvailable: boolean
  dirtyIds: string[]
}) {
  const { t } = useTranslation()
  const feedbackTimerRef = React.useRef<number | null>(null)
  const tabArea = React.useRef<HTMLDivElement>(null)
  const [keyboard, setKeyboard] = React.useState(false)
  const [announcement, setAnnouncement] = React.useState("")
  const [copiedId, setCopiedId] = React.useState<string | null>(null)
  const copied = copiedId === activeFile?.id
  const [pendingClose, setPendingClose] = React.useState<{ all: true } | { file: PreviewFile } | null>(null)
  const modes: { value: FilePreviewMode; label: string; hint?: string }[] = []
  if (sourceAvailable) modes.push({ value: "source", label: t("filePreview.source") })
  if (renderAvailable) modes.push({ value: "render", label: t("filePreview.preview") })
  if (officeAvailable) modes.push({ value: "office", label: t("filePreview.officeEditor.mode") })
  if (editAvailable) modes.push({
    value: "edit", label: t("filePreview.edit"),
    hint: activeFile?.renderKind === "html" ? t("filePreview.htmlAssist.modeHint") : t("filePreview.officeAssist.modeHint"),
  })
  const currentMode = modes.find((option) => option.value === mode)
  const chooseMode = (value: string) => {
    const option = modes.find((item) => item.value === value)
    if (option) onModeChange(option.value)
  }

  React.useEffect(
    () => () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current)
      }
    },
    []
  )

  const announce = React.useCallback((message: string) => {
    setAnnouncement(message)

    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current)
    }

    feedbackTimerRef.current = window.setTimeout(() => {
      setAnnouncement("")
      setCopiedId(null)
    }, 1600)
  }, [])

  const handleCopy = async () => {
    if (activeFile?.content === undefined) {
      return
    }

    try {
      await writeClipboardText(activeFile.content)
      setCopiedId(activeFile.id)
      announce(t("filePreview.copied"))
    } catch {
      announce(t("filePreview.copyFailed"))
    }
  }

  const store = useDraftStore()
  const scope = useFileScope()
  const orphan = store && activeFile?.status === "error"
    ? store.getSnapshot().entries.find(entry => entry.scope === scope && entry.path === activeFile.path && entry.count)
    : undefined
  const downloadLabel = t(orphan ? "drafts.download" : "filePreview.download")
  const handleDownload = () => {
    if (!activeFile) return
    if (orphan && store) {
      void store.read(orphan).then(body => {
        if (!body) throw Error("Draft removed")
        return downloadDraft(orphan, body)
      }).catch(() => store.report("read"))
      return
    }
    onDownload(activeFile)
    announce(t("filePreview.downloadStarted"))
  }

  const close = (file?: PreviewFile, keep = false) => {
    if (file) onFileClose(file.id, keep)
    else onCloseAll(keep)
    requestAnimationFrame(() => {
      const current = tabArea.current?.querySelector<HTMLElement>('[aria-selected="true"], [data-file-switcher]')
      if (current) current.focus({ preventScroll: true })
      else onLastFileClose?.()
    })
  }

  const closeButton = (file: PreviewFile) => {
    const label = t("filePreview.closeFile", { fileName: fileName(file) })
    return (
      <TooltipHint content={label}>
        <Button
          type="button" variant="ghost" size="icon-xs" aria-label={label}
          className={cn(
            "rounded-sm border-0 shadow-none",
            narrow ? "size-7" : "absolute top-1/2 right-1 z-10 size-5 -translate-y-1/2",
            !narrow && file !== activeFile && "pointer-fine:opacity-0 group-hover/file-tab:opacity-100 group-focus-within/file-tab:opacity-100"
          )}
          onClick={() => dirtyIds.includes(file.id) ? setPendingClose({ file }) : close(file)}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </TooltipHint>
    )
  }

  const canCopy = activeFile?.content !== undefined
  const canDownload = activeFile && activeFile.status !== "loading"
  const copyLabel = copied ? t("filePreview.copied") : t("filePreview.copy")
  const copyIcon = copied ? <CheckIcon /> : <CopyIcon />
  const moreActions = narrow && (canCopy || canDownload)
  const tabId = (file: PreviewFile) => `${fileTabsId}-tab-${encodeURIComponent(file.id)}`
  const names = new Set<string>()
  const duplicates = new Set<string>()
  for (const file of files) {
    if (names.has(file.name)) duplicates.add(file.name)
    names.add(file.name)
  }

  function fileName(file: PreviewFile) {
    return duplicates.has(file.name) ? file.path : file.name
  }

  function labelFor(file: PreviewFile) {
    return dirtyIds.includes(file.id) ? `${fileName(file)} · ${t("filePreview.officeEditor.unsaved")}` : fileName(file)
  }

  return (
    <div
      className={cn(
        "file-preview-toolbar flex h-11 shrink-0 items-center shadow-[inset_0_-1px_0_var(--border)]",
        compact || narrow ? "gap-1 px-1.5" : "gap-2 px-3"
      )}
      onKeyDownCapture={() => setKeyboard(true)}
      onPointerDownCapture={() => setKeyboard(false)}
    >
      <div ref={tabArea} className="file-preview-toolbar__tabs min-w-0 flex-1">
        {!activeFile ? (
          <span className="block truncate px-1 text-xs text-muted-foreground">{t("filePreview.noOpenFiles")}</span>
        ) : narrow ? (
          <div className="flex min-w-0 items-center">
            <DropdownMenu>
              <FileTabHint file={activeFile} dirty={dirtyIds.includes(activeFile.id)}>
                <DropdownMenuTrigger
                  render={<Button data-file-switcher="" id={tabId(activeFile)} aria-label={labelFor(activeFile)} variant="ghost" size="sm"
                    className="min-w-0 shrink gap-1.5 px-1.5 text-xs font-normal" />}
                >
                  <FileLabel file={activeFile} dirty={dirtyIds.includes(activeFile.id)} />
                  <ChevronDownIcon />
                </DropdownMenuTrigger>
              </FileTabHint>
              <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-2rem)]">
                <DropdownMenuRadioGroup aria-label={t("filePreview.openFiles")} value={activeFile.id} onValueChange={onActiveFileChange}>
                  {files.map((file) => (
                    <DropdownMenuRadioItem closeOnClick key={file.id} value={file.id} className="text-xs">
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex items-center gap-1.5">
                          <FileLabel file={file} dirty={dirtyIds.includes(file.id)} />
                        </span>
                        <span className="wrap-anywhere text-muted-foreground">{file.path}</span>
                        <FileDraftTokens file={file} dirty={dirtyIds.includes(file.id)} />
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {closeButton(activeFile)}
          </div>
        ) : (
          <Tabs variant="underline" value={activeFile.id} onValueChange={onActiveFileChange}
            transition={keyboard ? { duration: 0 } : undefined}>
            <TabsList aria-label={t("filePreview.openFiles")} className="h-10 gap-1 border-b-2">
              {files.map((file) => (
                <div key={file.id} data-file-preview-tab className="group/file-tab relative inline-flex h-full shrink-0 items-center">
                  <FileTabHint file={file} dirty={dirtyIds.includes(file.id)}>
                    <TabsTrigger
                      id={tabId(file)}
                      aria-label={labelFor(file)}
                      aria-controls={`${fileTabsId}-panel-${encodeURIComponent(file.id)}`}
                      value={file.id}
                      className="mb-0 h-full max-w-52 min-h-0 min-w-0 justify-start gap-1.5 px-2 py-0 pr-7 text-xs font-normal aria-selected:max-w-64"
                      indicatorClassName="-bottom-0.5 h-0.5"
                    >
                      <FileLabel file={file} dirty={dirtyIds.includes(file.id)}
                        parent={duplicates.has(file.name) ? file.path.split("/").at(-2) : undefined} />
                    </TabsTrigger>
                  </FileTabHint>
                  {closeButton(file)}
                </div>
              ))}
            </TabsList>
          </Tabs>
        )}
      </div>

      {activeFile && (
        <div data-file-preview-controls className="flex shrink-0 items-center gap-1">
          {!narrow && activeFile.renderKind === "pdf" && mode === "render" && (
            <div ref={pdfToolbarRef} className="empty:hidden" />
          )}
          {modes.length > 1 && currentMode && (narrow ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="secondary" size="sm" className="gap-1 px-2 text-xs font-normal" />}>
                {currentMode.label}<ChevronDownIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto">
                <DropdownMenuRadioGroup aria-label={t("filePreview.modeLabel")} value={currentMode.value} onValueChange={chooseMode}>
                  {modes.map(({ value, label }) => <DropdownMenuRadioItem closeOnClick key={value} value={value} className="text-xs">{label}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Tabs variant="segment" value={currentMode.value} transition={keyboard ? { duration: 0 } : SPRING_LAYOUT}
              onValueChange={chooseMode}>
              <TabsList aria-label={t("filePreview.modeLabel")} className="flex h-7 bg-tabs-background">
                {modes.map(({ value, label, hint }) => (
                  <TooltipHint key={value} content={hint}>
                    <TabsTrigger value={value} aria-label={label} className="flex h-6 px-1.5 py-0 text-[11px] leading-4 font-normal" indicatorClassName="inset-0.5">
                      {label}
                    </TabsTrigger>
                  </TooltipHint>
                ))}
              </TabsList>
            </Tabs>
          ))}
          <FileAssistToggle />
          {!narrow && canCopy && <TooltipHint content={copyLabel}>
            <Button variant="ghost" size="icon-sm" aria-label={copyLabel} onClick={handleCopy}>{copyIcon}</Button>
          </TooltipHint>}
          {!narrow && canDownload && <TooltipHint content={downloadLabel}>
            <Button variant="ghost" size="icon-sm" aria-label={downloadLabel} onClick={handleDownload}><DownloadIcon /></Button>
          </TooltipHint>}
          {(moreActions || files.length > 1) && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("filePreview.moreActions")} />}>
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto">
                {narrow && canCopy && <DropdownMenuItem onClick={handleCopy}>{copyIcon}{copyLabel}</DropdownMenuItem>}
                {narrow && canDownload && <DropdownMenuItem onClick={handleDownload}><DownloadIcon />{downloadLabel}</DropdownMenuItem>}
                {moreActions && files.length > 1 && <DropdownMenuSeparator />}
                {files.length > 1 && <DropdownMenuItem onClick={() => dirtyIds.length ? setPendingClose({ all: true }) : close()}>
                  <XIcon />{t("filePreview.closeAll")}
                </DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <AlertDialog open={pendingClose !== null} onOpenChange={(open) => { if (!open) setPendingClose(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("filePreview.officeEditor.discardTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingClose && "file" in pendingClose
                ? t("filePreview.officeEditor.discardFile", { name: pendingClose.file.name })
                : t("filePreview.officeEditor.discardAll")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("filePreview.officeEditor.keepEditing")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (pendingClose) close("file" in pendingClose ? pendingClose.file : undefined, true)
              setPendingClose(null)
            }}>{t("drafts.keep")}</AlertDialogAction>
            <AlertDialogAction variant="destructive" onClick={() => {
              if (pendingClose) close("file" in pendingClose ? pendingClose.file : undefined)
              setPendingClose(null)
            }}>
              {t("filePreview.officeEditor.discard")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
