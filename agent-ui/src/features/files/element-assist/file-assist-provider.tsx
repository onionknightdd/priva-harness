import * as React from "react"
import { useTranslation } from "react-i18next"

import { isElementFileAnnotation, type FileAnnotation, type FileAnnotationInput, type ElementFileAnnotation, type PdfFileAnnotation } from "@/features/agent-message/file-annotation"
import { useDraftRoute, useDraftSelector, useDraftStore, useFileScope } from "@/features/drafts/draft-context"
import { persistAnnotations } from "./annotation-recovery"
import { storedSelection } from "@/features/drafts/annotation-edits"
import { useAnnotationView, type AnnotationView } from "@/features/annotations/use-annotation-view"
import { canEditOfficeFile, canShowAgentAssist, type FilePreviewMode, type PreviewFile } from "@/features/files/model/file.types"
import { isCsvSource } from "../preview/renderers/spreadsheet-source"
import { useOptionalWorkspaceFiles } from "@/features/workspace/workspace-files-context"

import type { OfficeElementTarget } from "../office-assist/office-assist.types"
import type { PreviewSelectionBox } from "../selection"
import { HTML_TARGET_LIMITS, type HtmlElementTarget } from "../html-assist/html-assist.types"

export type FileElementTarget = OfficeElementTarget | HtmlElementTarget

type NativeAnnotation = Extract<FileAnnotation, { kind: "text" | "spreadsheet" }> | Omit<PdfFileAnnotation, "selectionId" | "index">
type NativePosition = { column: number } | { range: Range } | { sheet: number; row: number; col: number } | { boxes: PreviewSelectionBox[] }
export type SavedFileSelection = {
  annotation: ElementFileAnnotation | (NativeAnnotation & { selectionId: string; index: number })
  question: string
  unfinished?: boolean
  destination?: string
  position?: NativePosition
}
export type FileSession = { revision: string; nextIndex: number; items: SavedFileSelection[] }
type SelectionValidator = (annotations: ElementFileAnnotation[]) => Promise<boolean>

type FileAssistContextValue = {
  activeFile: PreviewFile | null
  mismatch: boolean
  enabled: boolean
  native: boolean
  start: () => void
  stop: () => void
  view: AnnotationView
  nextIndex: number
  pauseInput: () => void
  remember: (question: string, annotation?: NativeAnnotation, position?: NativePosition) => void
  finish: (id: string) => void
  addSelection: (annotation: NativeAnnotation, position: NativePosition, question: string) => void
  edit: (id: string, question: string) => void
  sending: boolean
  items: SavedFileSelection[]
  lastOfficeBatch: (fileId: string, revision: string) => SavedFileSelection[]
  draft: FileElementTarget | null
  clearEpoch: number
  error: string | null
  rebindHtml: (locators: Map<string, HtmlElementTarget["locator"]>) => void
  registerRevision: (fileId: string, revision: string) => void
  registerValidator: (fileId: string, validate: SelectionValidator) => () => void
  lock: (target: FileElementTarget) => void
  cancelDraft: () => void
  confirm: (question: string) => void
  remove: (selectionId: string) => void
  clear: () => void
  send: () => Promise<void>
  reportError: (message: string | null) => void
}

const FileAssistContext = React.createContext<FileAssistContextValue | null>(null)

export function isFileAssistFile(file: PreviewFile | null) {
  return file?.renderKind === "document" || file?.renderKind === "presentation" || file?.renderKind === "html"
}

export function FileAssistProvider({ active = true, activeFile, files, mode, children }: {
  active?: boolean
  activeFile: PreviewFile | null
  files: PreviewFile[]
  mode: FilePreviewMode | null
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const workspace = useOptionalWorkspaceFiles()
  const store = useDraftStore()
  const owner = useFileScope()
  const route = useDraftRoute()
  const path = activeFile?.path
  const target = React.useMemo(() => ({ scope: owner, kind: "annotations" as const, path: path ?? "" }), [owner, path])
  const revision = useDraftSelector(() => store?.find(target)?.revision)
  const lastWrite = React.useRef<string | undefined>(undefined)
  const [mismatch, setMismatch] = React.useState(false)
  const [sessions, setSessions] = React.useState<Record<string, FileSession>>({})
  const [draft, setDraftState] = React.useState<FileElementTarget | null>(null)
  const [clearEpoch, setClearEpoch] = React.useState(0)
  const [error, setError] = React.useState<string | null>(null)
  const [sending, setSending] = React.useState(false)
  const validators = React.useRef(new Map<string, SelectionValidator>())
  const batches = React.useRef(new Map<string, { revision: string; items: SavedFileSelection[] }>())
  const lastOfficeBatch = React.useCallback((fileId: string, revision: string) => {
    const batch = batches.current.get(fileId)
    return batch?.revision === revision ? batch.items : []
  }, [])
  const delivery = React.useRef<symbol | null>(null)
  const draftRef = React.useRef(draft)
  draftRef.current = draft
  const setDraft = React.useCallback((target: FileElementTarget | null) => {
    draftRef.current = target
    setDraftState(target)
  }, [])
  const invalidateDelivery = React.useCallback(() => {
    delivery.current = null
    setSending(false)
  }, [])
  const view = useAnnotationView()
  const { reset } = view
  const [started, setStarted] = React.useState(false)
  const missing = activeFile?.status === "error" && !!revision
  const native = missing || (!!activeFile && active && activeFile.status !== "loading" && activeFile.status !== "error" && (
    (mode === "source" && activeFile.content !== undefined && !canShowAgentAssist(activeFile) && !isCsvSource(activeFile.name, activeFile.mediaType)) ||
    (mode === "render" && (activeFile.renderKind === "spreadsheet" || activeFile.renderKind === "pdf"))))
  const enabled = (native && started) || (active && mode === "edit" && isFileAssistFile(activeFile))
  const enabledRef = React.useRef(enabled)
  enabledRef.current = enabled
  const activeRef = React.useRef(activeFile)
  const sessionsRef = React.useRef(sessions)
  activeRef.current = activeFile
  sessionsRef.current = sessions
  const session = activeFile ? sessions[activeFile.id] : undefined
  const items = mismatch ? session?.items.map(item => ({ ...item, position: undefined })) ?? [] : session?.items ?? []
  const input = React.useRef<SavedFileSelection | null>(null)
  // The disk revision can advance while a preview is pinned by a draft.
  // Office renderers register the SHA of the version actually on screen.
  const scopeRevision = canEditOfficeFile(activeFile) ? undefined : activeFile?.revision

  React.useEffect(() => {
    invalidateDelivery()
    reset()
    lastWrite.current = undefined
    input.current = null
    setMismatch(false)
    setStarted(false)
    setDraft(null)
    setError(null)
    setClearEpoch((epoch) => epoch + 1)
    // Mounted viewers keep their registered revision when a tab or panel closes.
    setSessions((current) => Object.fromEntries(Object.entries(current).map(([id, session]) => [
      id, { ...session, nextIndex: 1, items: [] },
    ])))
    return () => {
      delivery.current = null
      store?.flushInput(target)
    }
  }, [active, activeFile?.id, activeFile?.content, scopeRevision, activeFile?.renderSource, invalidateDelivery, mode, reset, setDraft, store, target])

  React.useEffect(() => {
    const openIds = new Set(files.map((file) => file.id))
    for (const id of batches.current.keys()) if (!openIds.has(id)) batches.current.delete(id)
    setSessions((current) => {
      const closed = Object.keys(current).filter((id) => !openIds.has(id))
      if (!closed.length) return current
      const next = { ...current }
      for (const id of closed) delete next[id]
      return next
    })
  }, [files])

  const elementRevision = isFileAssistFile(activeFile) ? session?.revision : undefined
  const base = isFileAssistFile(activeFile) && mode === "edit" ? elementRevision : activeFile?.revision
  const currentId = activeFile?.id
  const supported = native || (mode === "edit" && isFileAssistFile(activeFile))
  const { locate } = view
  React.useEffect(() => {
    if (!store || !currentId || !active || !supported || (!base && !missing) || activeFile?.status === "loading") return
    if (revision === lastWrite.current) return
    if (!revision) {
      setSessions(current => {
        const entry = current[currentId]
        return entry ? { ...current, [currentId]: { ...entry, items: [], nextIndex: 1 } } : current
      })
      lastWrite.current = undefined
      setStarted(false)
      return
    }
    const saved = store.find(target)
    if (!saved || (!missing && saved.mode !== mode)) return
    let cancelled = false
    void store.json<FileSession>(target).then(data => {
      if (cancelled || !data || store.find(target)?.revision !== revision) return
      lastWrite.current = revision
      if (missing || base !== saved.base) {
        setMismatch(true)
        setError(t("drafts.changed"))
        setStarted(true)
        sessionsRef.current = { ...sessionsRef.current, [currentId]: data }
        setSessions(sessionsRef.current)
        return
      }
      // The live popover still owns this input. Its number may have moved
      // after merging a selection made while the previous notes were loading.
      const live = data.items.find(item => item.annotation.selectionId === input.current?.annotation.selectionId)
      if (live && input.current) {
        input.current = { ...input.current, annotation: live.annotation }
        data = { ...data, items: data.items.filter(item => item !== live), nextIndex: live.annotation.index }
      }
      sessionsRef.current = { ...sessionsRef.current, [currentId]: data }
      setSessions(sessionsRef.current)
      setStarted(true)
      const partial = data.items.find(item => item.unfinished)
      if (partial) locate(partial.annotation.selectionId, true)
    }).catch(() => store.report("read"))
    return () => { cancelled = true }
  }, [store, target, currentId, active, supported, missing, activeFile?.status, mode, revision, base, locate, t])

  const persist = React.useCallback((value: FileSession, editing?: SavedFileSelection) => {
    if (!store || !target.path || mismatch) return
    const previous = lastWrite.current
    const ready = store.getSnapshot().ready && store.find(target)?.revision === previous
    const commit = () => {
      persistAnnotations(store, target, value, mode, base)
      if (activeRef.current?.path === target.path) lastWrite.current = store.find(target)?.revision
    }
    if (ready && !editing) { commit(); return }
    if (!value.items.length) { store.cancelInput(target); return }
    const changes = ready && editing ? [editing] : value.items
    store.stageInput({ target, previous, mode: mode ?? undefined, base, revision: value.revision,
      items: changes.map(storedSelection) }, ready ? commit : undefined)
  }, [store, target, mismatch, mode, base])

  const change = React.useCallback((update: (value: FileSession) => FileSession, editing?: string) => {
    if (!currentId || mismatch) return
    const next = update(sessionsRef.current[currentId] ?? { revision: "", nextIndex: 1, items: [] })
    sessionsRef.current = { ...sessionsRef.current, [currentId]: next }
    setSessions(sessionsRef.current)
    persist(next, editing ? next.items.find(item => item.annotation.selectionId === editing) : undefined)
  }, [currentId, mismatch, persist])

  const pauseInput = () => {
    const partial = input.current
    if (!partial || currentId !== activeRef.current?.id) return
    input.current = null
    change(current => ({ ...current, nextIndex: current.nextIndex + 1, items: [...current.items, partial] }))
  }
  // The live popover owns the text. A crash can recover it in the editable
  // list, where it still needs explicit confirmation before handoff.
  const remember = (question: string, nativeTarget?: NativeAnnotation, position?: NativePosition) => {
    if (!store || !currentId || !path) return
    const current = sessionsRef.current[currentId] ?? { revision: "", nextIndex: 1, items: [] }
    if (!question) { input.current = null; persist(current); return }
    const id = { selectionId: input.current?.annotation.selectionId ?? crypto.randomUUID(), index: current.nextIndex }
    const element = draftRef.current
    const annotation = nativeTarget ? { ...nativeTarget, ...id } : element && {
      ...element, ...id, selectedText: element.text, filePath: path, fileRevision: current.revision,
    }
    if (!annotation) return
    input.current = { annotation, position, question, unfinished: true }
    persist({ ...current, nextIndex: current.nextIndex + 1, items: [...current.items, input.current] }, input.current)
  }

  const rebindHtml = (locators: Map<string, HtmlElementTarget["locator"]>) => {
    if (!currentId) return
    setSessions(current => {
      const session = current[currentId]
      if (!session) return current
      const items = session.items.map(item => {
        const locator = locators.get(item.annotation.selectionId)
        return locator && item.annotation.kind === "html" ? { ...item, annotation: { ...item.annotation, locator } } : item
      })
      return { ...current, [currentId]: { ...session, items } }
    })
  }
  const registerValidator = React.useCallback((fileId: string, validate: SelectionValidator) => {
    validators.current.set(fileId, validate)
    return () => {
      if (validators.current.get(fileId) === validate) validators.current.delete(fileId)
    }
  }, [])

  const registerRevision = React.useCallback((fileId: string, revision: string) => {
    const previous = sessionsRef.current[fileId]
    if (previous && previous.revision !== revision && activeRef.current?.id === fileId) {
      lastWrite.current = undefined
      invalidateDelivery()
      reset()
      setError(null)
      setDraft(null)
      setClearEpoch((epoch) => epoch + 1)
    }
    setSessions((current) => current[fileId]?.revision === revision ? current : {
      ...current,
      [fileId]: { revision, nextIndex: 1, items: [] },
    })
  }, [invalidateDelivery, reset, setDraft])
  const lock = React.useCallback((target: FileElementTarget) => {
    if (enabledRef.current && activeRef.current?.renderKind === target.kind) setDraft(target)
  }, [setDraft])
  const cancelDraft = React.useCallback(() => setDraft(null), [setDraft])
  const clear = React.useCallback(() => {
    invalidateDelivery()
    reset()
    const fileId = activeRef.current?.id
    setDraft(null)
    setError(null)
    setClearEpoch((epoch) => epoch + 1)
    if (!fileId) return
    input.current = null
    if (store?.find(target)?.revision === lastWrite.current) store?.remove(target)
    else store?.cancelInput(target)
    lastWrite.current = undefined
    setMismatch(false)
    setSessions(current => ({ ...current, [fileId]: { revision: current[fileId]?.revision ?? "", nextIndex: 1, items: [] } }))
  }, [invalidateDelivery, reset, setDraft, store, target])
  const addSelection = (annotation: NativeAnnotation, position: NativePosition, question: string) => {
    if (!native || !activeFile || annotation.filePath !== activeFile.path) return
    const selectionId = input.current?.annotation.selectionId ?? crypto.randomUUID()
    input.current = null
    invalidateDelivery()
    reset()
    setStarted(true)
    setError(null)
    change(session => {
      const item = { annotation: { ...annotation, selectionId, index: session.nextIndex }, position, question }
      return { ...session, nextIndex: session.nextIndex + 1, items: [...session.items, item] }
    })
  }
  const edit = (id: string, question: string) => {
    invalidateDelivery()
    change(session => ({ ...session, items: session.items.map(item => item.annotation.selectionId === id
      ? { ...item, question, destination: undefined } : item) }), id)
  }
  const finish = (id: string) => {
    change(session => ({ ...session, items: session.items.map(item => item.annotation.selectionId === id
      ? { ...item, unfinished: false } : item) }))
  }
  const confirm = React.useCallback((question: string) => {
    const file = activeRef.current
    const draft = draftRef.current
    if (!enabledRef.current || !file || !draft || file.renderKind !== draft.kind) return
    const currentSession = sessionsRef.current[file.id]
    if (!currentSession) return
    if (draft.kind === "html" && currentSession.items.length >= HTML_TARGET_LIMITS.items) {
      setError(t("filePreview.htmlAssist.limitReached", { count: HTML_TARGET_LIMITS.items }))
      return
    }
    invalidateDelivery()
    reset()
    setError(null)
    const selectionId = input.current?.annotation.selectionId ?? crypto.randomUUID()
    input.current = null
    change(session => {
      const annotation: ElementFileAnnotation = {
        ...structuredClone(draft),
        filePath: file.path,
        fileRevision: session.revision,
        selectionId,
        index: session.nextIndex,
        selectedText: draft.text,
      }
      return { ...session, nextIndex: session.nextIndex + 1, items: [...session.items, { annotation, question }] }
    })
    setDraft(null)
    setClearEpoch((epoch) => epoch + 1)
  }, [change, invalidateDelivery, reset, setDraft, t])
  const remove = (selectionId: string) => {
    invalidateDelivery()
    if (mismatch && currentId) {
      const current = sessionsRef.current[currentId]
      const remaining = current.items.filter(item => item.annotation.selectionId !== selectionId)
      if (!remaining.length) { clear(); return }
      if (store) persistAnnotations(store, target, { ...current, items: remaining }, mode, store.find(target)?.base)
      return
    }
    change(session => ({ ...session, items: session.items.filter(item => item.annotation.selectionId !== selectionId) }))
  }
  const send = React.useCallback(async () => {
    const file = activeRef.current
    const items = file && sessionsRef.current[file.id]?.items
    if (input.current || mismatch || !file || !items?.length || items.some(item => item.unfinished) || !enabledRef.current || delivery.current) return
    const request = Symbol("file-annotation-delivery")
    delivery.current = request
    setSending(true)
    // Confirmation and delivery are separate: never include the unfinished draft.
    setDraft(null)
    setClearEpoch((epoch) => epoch + 1)
    const batch: FileAnnotationInput[] = items.map(({ annotation, question }) => {
      if (annotation.kind === "pdf" || isElementFileAnnotation(annotation)) return { annotation, question }
      // Source and sheet ranges use their line/cell addresses without UI numbering.
      const { index: _index, selectionId: _id, ...reference } = annotation
      return { annotation: reference, question }
    })
    try {
      const validate = validators.current.get(file.id)
      if (file.renderKind === "html" && !validate) throw new Error(t("filePreview.officeAssist.sendFailed"))
      if (validate && !await validate(batch.map(item => item.annotation).filter(isElementFileAnnotation))) return
      if (delivery.current !== request || !enabledRef.current || activeRef.current?.id !== file.id || sessionsRef.current[file.id]?.items !== items) return
      if (!workspace?.insertFileAnnotations(batch)) {
        setError(t("filePreview.officeAssist.sendFailed"))
        return
      }
      if (canEditOfficeFile(file)) {
        batches.current.set(file.id, { revision: sessionsRef.current[file.id].revision, items })
      }
      if (store) {
        change(session => ({ ...session, items: session.items.map(item => ({ ...item, destination: route.session })) }))
        setStarted(false)
        reset()
      } else clear()
    } catch (reason) {
      if (delivery.current === request) setError(reason instanceof Error ? reason.message : t("filePreview.officeAssist.sendFailed"))
    } finally {
      if (delivery.current === request) {
        delivery.current = null
        setSending(false)
      }
    }
  }, [change, clear, mismatch, reset, route.session, setDraft, store, t, workspace])

  return (
    <FileAssistContext value={{
      activeFile, mismatch, enabled, sending, items, remember, pauseInput, finish, lastOfficeBatch, draft, clearEpoch, error,
      native, start: () => setStarted(true), stop: () => { if (!store) clear(); setStarted(false) },
      view, nextIndex: session?.nextIndex ?? 1, addSelection, edit,
      rebindHtml, registerRevision, registerValidator, lock, cancelDraft, confirm, remove, clear, send, reportError: setError,
    }}>
      {children}
    </FileAssistContext>
  )
}

export function useFileAssist() {
  return React.useContext(FileAssistContext)
}
