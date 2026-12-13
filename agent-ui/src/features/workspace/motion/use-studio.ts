import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { useTranslation } from "react-i18next"
import { z } from "zod"
import { call, elementSelectionSchema, post, type Reference, type Seat, type Session } from "./api"
import { markMotionReload, rememberMotion } from "./resume"

const box = z.strictObject({ left: z.number(), top: z.number(), width: z.number().positive(), height: z.number().positive() })
const pickedElement = elementSelectionSchema.extend({ box })
export type VideoPick = { element: NonNullable<Reference["element"]>; box: z.infer<typeof box> }

export function useStudio(home: Session, session: Session, seat: Seat | null, visible: boolean, fail: (message: string) => void,
  annotating: boolean) {
  const { i18n } = useTranslation()
  const iframe = useRef<HTMLIFrameElement>(null)
  const [readyKey, setReadyKey] = useState<string>()
  const ready = !!seat && readyKey === seat.key
  const [detachedKey, setDetachedKey] = useState<string>()
  const detached = !!seat && detachedKey === seat.key
  const [saving, setSaving] = useState(false)
  const [pick, setPick] = useState<VideoPick | null>(null)
  const [viewport, setViewport] = useState<z.infer<typeof box>>()
  const [playhead, setPlayhead] = useState(0)
  const sequence = useRef(0)
  const cancelPick = useCallback(() => { sequence.current++; setPick(null) }, [])
  const position = useRef<{ key: string; seconds: number } | null>(null)
  const trackPosition = useEffectEvent((key: string, seconds: unknown) => {
    if (seat?.key !== key || detached || typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return
    position.current = { key, seconds }
    if (annotating) {
      setPlayhead(seconds)
      setPick(current => current && Math.abs(current.element.seconds - seconds) > 0.02 ? null : current)
    }
    rememberMotion(home, session, seat.project.projectId, seconds)
  })
  useEffect(() => {
    if (!seat || !ready || detached || !("sessionId" in home)) return
    // First send can bind a conversation while the same independent editor stays mounted.
    if (position.current?.key === seat.key) rememberMotion(home, session, seat.project.projectId, position.current.seconds)
    if (!visible) return
    const onHide = () => markMotionReload(home)
    window.addEventListener("pagehide", onHide)
    return () => window.removeEventListener("pagehide", onHide)
  }, [home, session, seat, ready, detached, visible])
  const pending = useRef(new Map<string, (error?: string) => void>())
  const send = useCallback((type: string, data = {}) => {
    if (seat) iframe.current?.contentWindow?.postMessage({ type, project: seat.project.projectId, ...data }, new URL(seat.url).origin)
  }, [seat])
  const flush = useCallback(async () => {
    if (!seat || !ready) return
    const id = crypto.randomUUID()
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { pending.current.delete(id); reject(new Error(i18n.t("workspace.motion.saveFailed"))) }, 15000)
      pending.current.set(id, error => {
        clearTimeout(timer)
        pending.current.delete(id)
        if (error) reject(new Error(error))
        else resolve()
      })
      send("flush", { id })
    })
  }, [ready, seat, send, i18n])

  const action = visible && ready && !detached && annotating ? i18n.t("filePreview.edit") : ""
  useEffect(() => {
    if (ready) send("elementAction", { label: action })
    if (!action) cancelPick()
    else setPlayhead(position.current?.seconds ?? 0)
  }, [action, ready, send, cancelPick])
  const addElement = useEffectEvent(async (key: string, value: unknown, signal: AbortSignal) => {
    if (!action || seat?.key !== key) return
    cancelPick()
    const request = sequence.current
    if (value === null) return
    const selected = pickedElement.safeParse(value)
    if (!selected.success) return fail(i18n.t("workspace.motion.elementUnavailable"))
    try {
      await flush()
      if (signal.aborted || sequence.current !== request) return
      const { revision } = await call<{ revision: string }>(session, "get_project", {
        projectId: seat.project.projectId, element: selected.data.target,
      }, signal)
      if (signal.aborted || sequence.current !== request) return
      const { box, ...element } = selected.data
      setPlayhead(element.seconds)
      setPick({ box, element: { ...element, revision } })
      fail("")
    } catch (reason) {
      if (!signal.aborted && request === sequence.current) fail(/ELEMENT_NOT_UNIQUE|UNSUPPORTED_ELEMENT_SOURCE|VERSION_CONFLICT|ENOENT/.test(String(reason))
        ? i18n.t("workspace.motion.elementUnavailable") : String(reason))
    }
  })

  const deleteProject = async (expectedTitle: string, confirmed: true) => {
    if (!seat || !ready) throw new Error(i18n.t("workspace.motion.saveFailed"))
    await flush()
    // Stop media range requests before removing files. Keep the seat until
    // the Runner authorizes deletion, and remount on a rejected request.
    flushSync(() => {
      setDetachedKey(seat.key)
      setReadyKey(undefined)
    })
    try {
      return await post<{ selectedProjectId: string | null }>("delete", session, {
        projectId: seat.project.projectId, key: seat.key, expectedTitle, confirmed,
      })
    } catch (error) {
      setDetachedKey(undefined)
      throw error
    }
  }

  useEffect(() => {
    if (!seat || ready || detached) return
    const timeout = setTimeout(() => fail(i18n.t("workspace.motion.timeout")), 45000)
    return () => clearTimeout(timeout)
  }, [seat, ready, detached, fail, i18n])

  useEffect(() => {
    if (!seat) return
    const key = seat.key
    const controller = new AbortController()
    setSaving(false)
    let mounted = true
    let dirty = false
    const ping = async (release = false) => {
      try { await post("seat", session, { key, saving: dirty, release }) }
      catch (error) { if (mounted) fail(String(error)) }
    }
    const theme = () => send("theme", { theme: document.documentElement.classList.contains("dark") ? "dark" : "light" })
    const receive = (event: MessageEvent) => {
      if (event.source !== iframe.current?.contentWindow || event.origin !== new URL(seat.url).origin ||
        event.data?.project !== seat.project.projectId) return
      const { type, error, saving: busy, id } = event.data
      if (type === "addElement") void addElement(key, event.data.element, controller.signal)
      if (type === "annotationViewport") {
        const bounds = box.safeParse(event.data.box)
        if (bounds.success) setViewport(bounds.data)
      }
      if (type === "ready" || type === "position") trackPosition(key, event.data.seconds)
      if (type === "ready") { setReadyKey(key); theme() }
      if (type === "saved") pending.current.get(id)?.(error)
      if (type === "saving") {
        dirty = Boolean(busy || error)
        setSaving(dirty)
        void ping()
      }
      if (type === "failed" || (type === "saving" && error)) fail(String(error))
    }
    const interval = setInterval(() => { void ping() }, 30000)
    const observer = new MutationObserver(theme)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    window.addEventListener("message", receive)
    const requests = pending.current
    return () => {
      mounted = false
      controller.abort()
      clearInterval(interval)
      observer.disconnect()
      window.removeEventListener("message", receive)
      for (const done of requests.values()) done(i18n.t("workspace.motion.saveFailed"))
      void ping(true)
    }
  }, [session, seat, send, fail, i18n])
  useEffect(() => {
    if (ready) send("visibility", { visible })
  }, [ready, send, visible])
  useEffect(() => {
    if (!visible && !saving) void flush().catch(error => fail(String(error)))
  }, [visible, saving, flush, fail])
  return { iframe, send, ready, saving: !!seat && saving, flush, detached, deleteProject, pick, playhead, viewport, cancelPick }
}
