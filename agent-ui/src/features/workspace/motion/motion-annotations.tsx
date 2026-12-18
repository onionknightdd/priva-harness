import { useRecordDraft } from "@/features/drafts/use-record-draft"
import { useDraftRoute } from "@/features/drafts/draft-context"
import { appendMotionDraft } from "@/features/agent-message/message-select-action"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { MessageSquarePlusIcon } from "lucide-react"
import { useReducedMotion } from "motion/react"
import { useTranslation } from "react-i18next"

import { SelectionActionsPopover } from "@/components/primitives/selection-actions-popover"
import { AnnotationBar, AnnotationPin } from "@/features/annotations/annotation-bar"
import { createPinLayout, useAnnotationView } from "@/features/annotations/use-annotation-view"
import type { MotionDraft } from "../workspace-motion-context"
import { call, elementTime, type Project, type Session } from "./api"
import type { useStudio, VideoPick } from "./use-studio"

type Note = VideoPick & { id: string; index: number; question: string; unfinished?: boolean }

export function MotionAnnotations({ studio, project, session, onDraft, onExit }: {
  studio: ReturnType<typeof useStudio>
  project: Project
  session: Session
  onDraft: (draft: MotionDraft) => void
  onExit: () => void
}) {
  const { t } = useTranslation()
  const reduce = useReducedMotion()
  const view = useAnnotationView()
  const [items, setItems] = useState<Note[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const nextIndex = useRef(1)
  const menuRef = useRef<HTMLDivElement>(null)
  const delivery = useRef<AbortController | null>(null)
  const { iframe, pick, viewport, playhead, cancelPick, send } = studio
  const [origin, setOrigin] = useState({ left: 0, top: 0 })
  useLayoutEffect(() => {
    const frame = iframe.current
    if (!frame) return
    const measure = () => {
      const { left, top } = frame.getBoundingClientRect()
      setOrigin({ left, top })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    document.addEventListener("scroll", measure, true)
    return () => {
      observer.disconnect()
      document.removeEventListener("scroll", measure, true)
    }
  }, [iframe, viewport, pick])
  useEffect(() => () => { delivery.current?.abort() }, [])
  useEffect(() => {
    if (!pick) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) cancelPick()
    }
    const escape = (event: KeyboardEvent) => {
      if (!event.isComposing && event.key === "Escape") cancelPick()
    }
    document.addEventListener("pointerdown", dismiss, true)
    document.addEventListener("keydown", escape, true)
    return () => {
      document.removeEventListener("pointerdown", dismiss, true)
      document.removeEventListener("keydown", escape, true)
    }
  }, [pick, cancelPick])
  const focused = items.find(item => item.id === view.focus?.id)
  useEffect(() => {
    if (!focused || view.focus?.edit) return
    cancelPick()
    send("annotationSeek", { seconds: focused.element.seconds })
  }, [view.focus, focused, cancelPick, send])

  const { session: destination } = useDraftRoute()
  const recovery = useRecordDraft<{ items: Note[]; handoff?: string; destination?: string }>(
    "motion", JSON.stringify([session.cwd, project.id]), value => {
      setItems(value.items)
      nextIndex.current = 1 + Math.max(0, ...value.items.map(item => item.index))
      const unfinished = value.items.find(item => item.unfinished)
      if (unfinished) view.locate(unfinished.id, true)
    })
  const update = (items: Note[]) => {
    setItems(items)
    if (items.length) recovery.save({ items })
    else recovery.clear()
  }
  const remember = (question: string) => {
    if (pick && question) recovery.save({ items: [...items, { ...pick, question, id: crypto.randomUUID(), index: nextIndex.current, unfinished: true }] })
    else update(items)
  }
  const clear = () => {
    recovery.clear()
    cancelPick()
    setItems([])
    nextIndex.current = 1
    setError("")
    view.reset()
  }
  const confirm = (question: string) => {
    if (!pick || busy) return
    const note = { ...pick, question, id: crypto.randomUUID(), index: nextIndex.current++ }
    update([...items, note])
    cancelPick()
    view.reset()
  }
  const add = async () => {
    if (!items.length || delivery.current) return
    cancelPick()
    const controller = new AbortController()
    delivery.current = controller
    setBusy(true)
    setError("")
    try {
      await studio.flush()
      if (controller.signal.aborted) return
      // Every target was resolved when picked. One check covers all notes on the same saved revision.
      const first = items[0].element
      if (items.some(item => item.element.revision !== first.revision)) throw new Error("VERSION_CONFLICT")
      await call(session, "get_project", { projectId: project.id, element: first.target, expectedRevision: first.revision }, controller.signal)
      if (controller.signal.aborted) return
      const payload = items.map(({ element, question }) => ({
        project: { projectId: project.id, title: project.title, ...(session.provider === "standalone" ? { directory: session.cwd } : {}), element },
        question,
      }))
      onDraft(payload)
      recovery.save({ items, handoff: appendMotionDraft("", payload).trim(), destination })
      view.reset()
      setItems([])
    } catch (reason) {
      if (!controller.signal.aborted) setError(/VERSION_CONFLICT|ELEMENT_NOT_UNIQUE|ENOENT/.test(String(reason)) ? t("annotations.changed") : String(reason))
    } finally {
      delivery.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const rect = ({ box }: VideoPick) => viewport && ({
    left: viewport.left + box.left * viewport.width, top: viewport.top + box.top * viewport.height,
    width: box.width * viewport.width, height: box.height * viewport.height,
  })
  const target = pick && rect(pick)
  const anchor = target ? { left: origin.left + target.left, width: target.width,
    top: origin.top + target.top, bottom: origin.top + target.top + target.height } : null
  const visible = view.hidden ? [] : items.filter(note => Math.abs(note.element.seconds - playhead) < 0.02)
  const pinStyle = createPinLayout(viewport)
  return <>
    {visible.map(note => {
      const bounds = rect(note)
      if (!bounds) return null
      return <div key={note.id} style={bounds} className="pointer-events-none absolute z-10 rounded-xs border border-blue-500 bg-blue-500/10">
        <AnnotationPin index={note.index} active={note === focused} style={pinStyle(bounds)}
          onClick={() => view.locate(note.id, true)} />
      </div>
    })}
    {target && <div className="pointer-events-none absolute z-10 rounded-xs border-2 border-blue-500 bg-blue-500/15" style={target}>
      <AnnotationPin index={nextIndex.current} active style={pinStyle(target)} />
    </div>}
    <SelectionActionsPopover key={pick ? JSON.stringify([pick.element.target, pick.element.seconds]) : "empty"}
      anchorRect={anchor} menuRef={menuRef} instant={Boolean(reduce)} kind="file" label={t("filePreview.selectionMenuLabel")}
      openInputActionId="annotate" actions={[{
        id: "annotate", label: t("annotations.action"), icon: <MessageSquarePlusIcon />,
        input: { placeholder: t("annotations.placeholder"), confirmLabel: t("annotations.save"), onDraft: remember, onConfirm: confirm },
      }]} />
    <AnnotationBar className="@max-[640px]/workbench:bottom-14"
      items={items.map(item => ({ ...item,
        finish: item.unfinished ? () => update(items.map(note => note.id === item.id ? { ...note, unfinished: false } : note)) : undefined,
        label: item.element.label + " · " + elementTime(item.element.seconds) }))}
      view={view} onClose={onExit} onClear={clear} onAdd={add} busy={busy} error={error}
      onRemove={id => { update(items.filter(note => note.id !== id)); setError("") }}
      onEdit={(id, question) => update(items.map(note => note.id === id ? { ...note, question } : note))} />
  </>
}
