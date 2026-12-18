import * as React from "react"
import { NotebookPenIcon, PencilIcon, RefreshCwIcon, Trash2Icon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/animate-ui/components/radix/tabs"
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { TooltipHint } from "@/components/ui/tooltip"
import { MarkdownRenderer } from "@/features/files/preview/renderers/markdown-renderer"
import type { ResolveMarkdownRelativeLink } from "@/features/files/preview/renderers/relative-markdown-links"
import { SourcePreview } from "@/features/files/preview/source-preview"
import { playEnter } from "@/lib/motion-effects"
import { cn } from "@/lib/utils"
import {
  deleteMemoryFile,
  formatMemoryBytes,
  MEMORY_MAX_BYTES,
  saveMemoryFile,
  stripMarkdownFrontmatter,
  utf8ByteLength,
  type MemoryDetail,
} from "./agent-resource-api"
import { errorMessage, ResourceRequestError, type ResourceQuery } from "./resource-api"
import { ResourceCopyButton } from "./resource-copy-button"
import { ResourceIconButton } from "./resource-icon-button"
import { ResourceEmpty, ResourceErrorState } from "./resource-shared"

const LEVEL_KEYS = new Set(["user", "global", "managed", "project", "local", "ancestor"])

export function MemoryDetailPane({
  detail,
  query,
  draftBase,
  editing,
  draft,
  onEditingChange,
  onDraftChange,
  onSaved,
  onDeleted,
  onReload,
  onRequestDiscard,
  resolveRelativeLink,
}: {
  detail: MemoryDetail
  query: ResourceQuery
  draftBase?: string
  editing: boolean
  draft: string
  onEditingChange: (editing: boolean) => void
  onDraftChange: (draft: string) => void
  onSaved: (updated: MemoryDetail) => Promise<void>
  onDeleted: (id: string) => void
  onReload: () => Promise<MemoryDetail>
  onRequestDiscard: (action: () => void) => void
  resolveRelativeLink?: ResolveMarkdownRelativeLink
}) {
  const { t } = useTranslation()
  const [viewMode, setViewMode] = React.useState<"preview" | "source">("preview")
  const [editTab, setEditTab] = React.useState<"edit" | "preview">("edit")
  const [deleting, setDeleting] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [reloading, setReloading] = React.useState(false)
  const [saved, setSaved] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [deleteError, setDeleteError] = React.useState<string | null>(null)
  const [conflict, setConflict] = React.useState(false)
  const pending = React.useRef(false)
  const editorRef = React.useRef<HTMLTextAreaElement>(null)
  const errorRef = React.useRef<HTMLDivElement>(null)
  const savedRef = React.useRef<HTMLParagraphElement>(null)
  const bodyRef = React.useRef<HTMLDivElement>(null)

  const dirty = editing && draft !== detail.content
  const draftBytes = React.useMemo(() => (editing ? utf8ByteLength(draft) : detail.size), [editing, draft, detail.size])
  const previewContent = React.useMemo(
    () => stripMarkdownFrontmatter(editing ? draft : detail.content),
    [editing, draft, detail.content],
  )
  const overLimit = editing && draftBytes > MEMORY_MAX_BYTES
  const canSave = detail.source.writable && dirty && !overLimit
  const rawLevel = detail.source.level ?? detail.source.scope
  const levelKey = LEVEL_KEYS.has(rawLevel) ? rawLevel : detail.source.scope

  React.useEffect(() => {
    if (editing && editTab === "edit") editorRef.current?.focus()
  }, [editing, editTab])

  React.useEffect(() => {
    if (!error) return
    return playEnter(errorRef.current, { x: -4 })
  }, [error])

  React.useEffect(() => {
    if (!saved || editing) return
    return playEnter(savedRef.current, { y: -3, duration: 180 })
  }, [saved, editing])

  React.useEffect(() => {
    return playEnter(bodyRef.current, { y: 4, duration: 180 })
  }, [editing])

  const startEdit = () => {
    if (!detail.source.writable || busy) return
    setError(null)
    setConflict(false)
    setSaved(false)
    setEditTab("edit")
    onDraftChange(detail.content)
    onEditingChange(true)
  }

  const finishCancel = () => {
    setError(null)
    setConflict(false)
    onDraftChange(detail.content)
    onEditingChange(false)
  }

  const requestCancel = () => {
    if (busy) return
    if (dirty) onRequestDiscard(finishCancel)
    else finishCancel()
  }

  const save = async () => {
    if (pending.current || !canSave) return
    pending.current = true
    setBusy(true)
    setSaving(true)
    setError(null)
    setConflict(false)
    setSaved(false)
    try {
      const updated = await saveMemoryFile(query, detail.id, draft, draftBase ?? detail.revision)
      await onSaved(updated)
      setSaved(true)
    } catch (reason) {
      setError(errorMessage(reason))
      setConflict(reason instanceof ResourceRequestError && reason.status === 409)
    } finally {
      pending.current = false
      setBusy(false)
      setSaving(false)
    }
  }

  const handleReload = async () => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setReloading(true)
    setError(null)
    try {
      const fresh = await onReload()
      setConflict(false)
      onDraftChange(fresh.content)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      pending.current = false
      setBusy(false)
      setReloading(false)
    }
  }

  const handleDelete = async () => {
    if (pending.current || !detail.canDelete) return
    pending.current = true
    setBusy(true)
    setDeleteError(null)
    setError(null)
    setConflict(false)
    try {
      await deleteMemoryFile(query, detail.id, detail.revision)
      setDeleting(false)
      onDeleted(detail.id)
    } catch (reason) {
      const isConflict = reason instanceof ResourceRequestError && reason.status === 409
      if (isConflict) {
        setError(errorMessage(reason))
        setConflict(true)
        setDeleting(false)
      } else {
        setDeleteError(errorMessage(reason))
      }
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const subtitle = !detail.source.writable
    ? t("resources.memoryReadOnlyHint")
    : detail.kind === "instruction" && !detail.enabled
      ? t("resources.memoryInactiveHint")
      : detail.kind === "auto" && !detail.enabled
        ? t("resources.memoryAutoDisabledHint")
        : detail.source.label

  const deleteTooltip = !detail.canDelete
    ? t(detail.kind === "instruction" ? "resources.memoryInstructionNoDelete" : !detail.source.writable ? "resources.memoryReadOnlyHint" : "resources.memoryCannotDelete")
    : t("resources.delete")

  return <>
    <div className="shrink-0 border-b px-5 py-4 sm:px-7" data-memory-header>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-1.5">
            <TooltipHint content={detail.path}>
              <h2 className="min-w-0 truncate text-base font-semibold">{detail.name}</h2>
            </TooltipHint>
            <Badge variant="outline" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">
              {t(`resources.memoryKinds.${detail.kind}`)}
            </Badge>
            <Badge variant="outline" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">
              {t(`resources.memoryLevels.${levelKey}`)}
            </Badge>
            {!detail.exists && <Badge variant="secondary" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">{t("resources.memoryNotCreated")}</Badge>}
            {!detail.source.writable && <Badge variant="outline" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">{t("resources.readOnly")}</Badge>}
            {!detail.enabled && <Badge variant="secondary" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">{t(detail.kind === "instruction" ? "resources.memoryInactive" : "resources.disabled")}</Badge>}
            {dirty && <Badge variant="secondary" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">{t("resources.memoryUnsaved")}</Badge>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2" aria-busy={busy || undefined}>
          {editing ? <>
            <Button variant="outline" size="sm" disabled={busy} onClick={requestCancel}>
              {t("resources.cancel")}
            </Button>
            <Button size="sm" disabled={busy || !canSave} onClick={() => void save()}>
              {saving ? t("resources.saving") : t("resources.save")}
            </Button>
          </> : <>
            <TooltipHint content={!detail.source.writable ? t("resources.memoryReadOnlyHint") : t("resources.edit")}>
              <span className="inline-flex">
                <ResourceIconButton
                  className={detail.source.writable ? "disabled:opacity-100" : undefined}
                  disabled={!detail.source.writable || busy}
                  aria-label={t("resources.edit")}
                  onClick={startEdit}
                >
                  <PencilIcon />
                </ResourceIconButton>
              </span>
            </TooltipHint>
            <TooltipHint content={deleteTooltip}>
              <span className="inline-flex">
                <ResourceIconButton
                  className={detail.canDelete ? "disabled:opacity-100" : undefined}
                  disabled={!detail.canDelete || busy}
                  aria-label={t("resources.delete")}
                  onClick={() => setDeleting(true)}
                >
                  <Trash2Icon />
                </ResourceIconButton>
              </span>
            </TooltipHint>
          </>}
        </div>
      </div>
      <p className="mt-2 break-words text-xs leading-5 text-muted-foreground">{subtitle}</p>
      {saved && !editing && <p ref={savedRef} role="status" className="mt-1.5 text-xs text-muted-foreground">{t("resources.memorySavedNotice")}</p>}
    </div>

    {(error || overLimit) && (
      <div ref={errorRef} role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-destructive/5 px-5 py-2.5 text-xs sm:px-7">
        <p className="min-w-0 flex-1 break-words text-destructive">{overLimit ? t("resources.memoryTooLarge") : error}</p>
        {conflict && (
          <Button variant="outline" size="xs" disabled={busy} onClick={() => void handleReload()}>
            <RefreshCwIcon className={cn("size-3", reloading && "animate-spin motion-reduce:animate-none")} />
            {t("resources.memoryReload")}
          </Button>
        )}
      </div>
    )}

    <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col">
      {editing ? (
        <Tabs value={editTab} onValueChange={(next) => setEditTab(next as "edit" | "preview")} className="min-h-0 flex-1 gap-0">
          <div className="flex h-9 min-w-0 shrink-0 items-center gap-3 border-b px-5 sm:px-7" data-memory-toolbar>
            <TooltipHint content={detail.path}>
              <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{detail.path}</p>
            </TooltipHint>
            <span className={cn("shrink-0 text-xs tabular-nums", overLimit ? "font-medium text-destructive" : "text-muted-foreground")}>
              {formatMemoryBytes(draftBytes)}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <ResourceCopyButton content={draft} />
              <TabsList className="h-6 rounded-md p-0.5" aria-label={t("resources.fileMode")}>
                <TabsTrigger className="px-2 py-0 text-xs leading-none" value="edit">{t("resources.edit")}</TabsTrigger>
                <TabsTrigger className="px-2 py-0 text-xs leading-none" value="preview">{t("resources.preview")}</TabsTrigger>
              </TabsList>
            </div>
          </div>
          <TabsContent value="edit" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <Textarea
              ref={editorRef}
              aria-label={t("resources.memoryEditorLabel")}
              aria-invalid={overLimit || undefined}
              placeholder={t("resources.memoryEditorPlaceholder")}
              value={draft}
              disabled={busy}
              spellCheck={false}
              onChange={(event) => onDraftChange(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                  event.preventDefault()
                  void save()
                }
              }}
              className="h-full min-h-0 flex-1 resize-none rounded-none border-0 bg-muted/20 px-5 py-4 font-mono text-[13px] leading-6 shadow-none [field-sizing:fixed] focus-visible:border-0 focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-muted/15 sm:px-7"
            />
          </TabsContent>
          <TabsContent value="preview" className="min-h-0 flex-1 overflow-auto">
            {previewContent.trim().length === 0 ? <ResourceEmpty text={t("resources.memoryEmptyContent")} /> : <MarkdownRenderer content={previewContent} resolveRelativeLink={resolveRelativeLink} />}
          </TabsContent>
        </Tabs>
      ) : !detail.exists ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-9 min-w-0 shrink-0 items-center gap-3 border-b px-5 sm:px-7" data-memory-toolbar>
            <TooltipHint content={detail.path}>
              <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{detail.path}</p>
            </TooltipHint>
          </div>
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
            <NotebookPenIcon aria-hidden className="size-7 stroke-1" />
            <p className="max-w-sm">{t("resources.memoryMissingHint")}</p>
            {detail.source.writable && (
              <Button size="sm" onClick={startEdit}>{t("resources.memoryCreateAndEdit")}</Button>
            )}
          </div>
        </div>
      ) : (
        <Tabs value={viewMode} onValueChange={(next) => setViewMode(next as "preview" | "source")} className="min-h-0 flex-1 gap-0">
          <div className="flex h-9 min-w-0 shrink-0 items-center gap-3 border-b px-5 sm:px-7" data-memory-toolbar>
            <TooltipHint content={detail.path}>
              <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{detail.path}</p>
            </TooltipHint>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatMemoryBytes(detail.size)}</span>
            <div className="flex shrink-0 items-center gap-2">
              <ResourceCopyButton key={detail.id} content={detail.content} />
              <TabsList className="h-6 rounded-md p-0.5" aria-label={t("resources.fileMode")}>
                <TabsTrigger className="px-2 py-0 text-xs leading-none" value="source">{t("resources.sourceCode")}</TabsTrigger>
                <TabsTrigger className="px-2 py-0 text-xs leading-none" value="preview">{t("resources.preview")}</TabsTrigger>
              </TabsList>
            </div>
          </div>
          <TabsContent value="source" className="min-h-0 flex-1 overflow-auto">
            <SourcePreview content={detail.content} fileName={detail.name} highlight />
          </TabsContent>
          <TabsContent value="preview" className="min-h-0 flex-1 overflow-auto">
            {previewContent.trim().length === 0 ? <ResourceEmpty text={t("resources.memoryEmptyContent")} /> : <MarkdownRenderer content={previewContent} resolveRelativeLink={resolveRelativeLink} />}
          </TabsContent>
        </Tabs>
      )}
    </div>

    <AlertDialog open={deleting} onOpenChange={(open) => { if (!busy) { setDeleting(open); if (!open) setDeleteError(null) } }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("resources.deleteTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("resources.deleteMemoryHint")}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1">
          <p className="break-all text-sm font-medium">{detail.name}</p>
          <p className="break-all text-xs text-muted-foreground">{detail.path}</p>
        </div>
        {deleteError && <ResourceErrorState message={deleteError} />}
        <AlertDialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => { setDeleting(false); setDeleteError(null) }}>{t("resources.cancel")}</Button>
          <Button variant="destructive" disabled={busy} onClick={() => void handleDelete()}>{t("resources.delete")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>
}
