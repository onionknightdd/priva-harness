import { useCallback, useEffect, useRef, useState } from "react"
import { send, socketUrl } from "@/lib/runner-request"
import { base, call, enqueue, expected, type Catalog, type Job, type Project, type Target, type Version, type Workspace } from "./api"
import { useLabels } from "./labels"

type PreviewRequest = { event: "capture_view" | "set_view"; versionId: string; view?: string; id: string }
type Message = PreviewRequest | { event: "project"; jobId: string } | {
  event: "ready"; versionId?: string; draftId?: string; outputs?: number; lastOutput?: string; native?: Project["native"]
}
const key = (session: Workspace) => "creativity-3d:" + JSON.stringify(session)
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const blank: Catalog = { projects: [], engines: [] }

export function useProject(home: Workspace, visible: boolean, target?: Target, consume?: (request: Target) => void) {
  const { label } = useLabels()
  const [session, setSession] = useState(home)
  const [catalog, setCatalog] = useState<Catalog>(blank)
  const [project, setProject] = useState<Project>()
  const [job, setJob] = useState<Job>()
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const [focus, setFocus] = useState<Target>()
  const [compare, setCompare] = useState<Version>()
  const [before, setBefore] = useState(true)
  const [undoIds, setUndoIds] = useState<string[]>([])
  const [redoIds, setRedoIds] = useState<string[]>([])
  const preview = useRef<((request: PreviewRequest) => Promise<object>) | undefined>(undefined)
  const current = useRef(project)
  current.current = project
  const ticket = useRef(0)
  const invalidate = useCallback(() => { ticket.current++ }, [])
  const writing = useRef(false)
  const refreshAfterWrite = useRef(false)
  const waiter = useRef<{ jobId: string; wake: () => void } | undefined>(undefined)
  const alive = useRef(true)
  const onError = useCallback((error: unknown) => setError(message(error)), [])
  const adopt = useCallback((next: Project, history = true) => {
    const previous = current.current
    const changed = previous?.projectId !== next.projectId
    if (changed || next.head.id !== previous?.head.id) {
      setCompare(undefined)
      if (history) {
        setUndoIds(next.history.slice(0, -1).map(i => i.id))
        setRedoIds([])
      }
    }
    current.current = next
    setProject(next)
  }, [])
  const read = useCallback(async (id: string, workspace: Workspace, history = true) => {
    const revision = ++ticket.current
    const next = await call<Project>(workspace, "get_project", { projectId: id })
    if (alive.current && revision === ticket.current) {
      adopt(next, history)
      sessionStorage.setItem(key(workspace), id)
    }
    return next
  }, [adopt])

  const refresh = useCallback(async () => {
    if (!session.cwd) return
    const id = current.current?.projectId
    const revision = ticket.current
    const listing = await call<Catalog>(session, "get_project")
    if (!alive.current || revision !== ticket.current) return
    setCatalog(listing)
    if (id && current.current?.projectId === id) await read(id, session)
  }, [read, session])
  const open = useCallback(async (id: string) => {
    if (writing.current) return
    setPending(true)
    setError("")
    try { await read(id, session) } catch (error) { onError(error) }
    finally { setPending(false) }
  }, [read, session, onError])

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; invalidate() }
  }, [invalidate])
  const previousHome = useRef(home)
  useEffect(() => {
    if (JSON.stringify(home) === JSON.stringify(previousHome.current)) return
    previousHome.current = home
    invalidate()
    current.current = undefined
    setProject(undefined)
    setCatalog(blank)
    setSession(home)
  }, [home, invalidate])

  useEffect(() => {
    if (!visible || writing.current) return
    const controller = new AbortController()
    const load = async () => {
      const signal = controller.signal
      // Returning from the app can target a directory opened manually in this workbench.
      const alreadyOpen = session.provider === "standalone" && current.current?.projectId === target?.projectId
      if (target && !target.file && target.projectId && !target.directory && !alreadyOpen && "sessionId" in home) {
        const result = await send<{ references: { projectId: string; directory: string }[] }>(base + "/references", home, signal)
        const link = result.references.find(v => v.projectId === target.projectId)
        const workspace = link ? { provider: "standalone" as const, cwd: link.directory } : home
        if (JSON.stringify(workspace) !== JSON.stringify(session)) { setSession(workspace); return }
      }
      if (!session.cwd) {
        if (target?.file) { setFocus(target); consume?.(target) }
        setPending(false)
        return
      }
      setPending(true)
      const listing = await call<Catalog>(session, "get_project", {}, signal)
      if (signal.aborted) return
      setCatalog(listing)
      const saved = sessionStorage.getItem(key(session))
      const selected = target?.projectId ?? listing.projects.find(p => p.id === saved)?.id ?? listing.projects[0]?.id
      if (selected) await read(selected, session)
      else { current.current = undefined; setProject(undefined) }
      if (signal.aborted) return
      if (target) { setFocus(target); consume?.(target) }
      setPending(false)
    }
    void load().catch(error => {
      if (!controller.signal.aborted) {
        onError(error)
        setPending(false)
        if (target) consume?.(target)
      }
    })
    return () => { controller.abort(); invalidate() }
  }, [session, home, target, consume, visible, onError, read, invalidate])

  const projectId = project?.projectId
  useEffect(() => {
    if (!visible || !projectId) return
    let active = true, connected = false, socket: WebSocket | undefined, timer: number | undefined
    const connect = () => {
      const stream = new WebSocket(socketUrl(base + "/events"))
      socket = stream
      stream.onopen = () => stream.send(JSON.stringify({ session, projectId }))
      stream.onmessage = event => {
        const input: Message = JSON.parse(event.data)
        if (!active) return
        if (input.event === "ready") {
          const p = current.current
          const matches = !connected && p?.projectId === projectId && p.head.id === input.versionId &&
            p.draft?.id === input.draftId && p.outputs.length === input.outputs && p.outputs.at(-1)?.id === input.lastOutput &&
            JSON.stringify(p.native) === JSON.stringify(input.native)
          connected = true
          if (matches) return
        }
        if (input.event === "project" || input.event === "ready") {
          if (input.event === "project" && input.jobId === waiter.current?.jobId) waiter.current.wake()
          if (writing.current) refreshAfterWrite.current = true
          else if (current.current?.projectId === projectId) void read(projectId, session).catch(onError)
          return
        }
        if (!("id" in input)) return
        const reply = (result: object) => {
          if (stream.readyState === WebSocket.OPEN) stream.send(JSON.stringify({ id: input.id, ...result }))
        }
        if (!preview.current) { reply({ error: "The 3D viewport is not visible" }); return }
        void preview.current(input).then(reply).catch(error => reply({ error: message(error).slice(0, 500) }))
      }
      stream.onclose = () => { if (active) timer = window.setTimeout(connect, 3000) }
    }
    connect()
    return () => { active = false; clearTimeout(timer); socket?.close() }
  }, [session, visible, projectId, read, onError])

  const mutate = useCallback(async (name: string, args: object, file?: File, history = true) => {
    if (writing.current) return
    writing.current = true
    refreshAfterWrite.current = false
    invalidate()
    setPending(true)
    setError("")
    try {
      let task = await enqueue(session, name, args, file)
      if (!alive.current) return
      setJob(task)
      while (!["completed", "failed", "cancelled"].includes(task.phase)) {
        await new Promise<void>(resolve => {
          const wake = () => { clearTimeout(timer); waiter.current = undefined; resolve() }
          const timer = window.setTimeout(wake, 320)
          waiter.current = { jobId: task.jobId, wake }
        })
        if (!alive.current) return
        task = await call<Job>(session, "get_job", { jobId: task.jobId, projectId: task.projectId })
        setJob(task)
      }
      if (task.phase === "failed") throw new Error(task.error)
      // The final read covers events up to this point. A second publisher can
      // still finish while that read or the catalog request is in flight.
      refreshAfterWrite.current = false
      if (task.phase === "cancelled") { await refresh(); return }
      const next = await read(task.projectId, session, history)
      setCatalog(await call<Catalog>(session, "get_project"))
      return next
    } catch (error) {
      onError(error)
      if (message(error).includes("VERSION_CONFLICT")) await refresh().catch(onError)
    } finally {
      setPending(false)
      setJob(undefined)
      writing.current = false
      const id = current.current?.projectId
      if (alive.current && refreshAfterWrite.current && id) void read(id, session).catch(onError)
    }
  }, [read, session, onError, refresh, invalidate])
  const commit = useCallback(async (discard = false) => {
    if (!project?.draft) return
    return await mutate(discard ? "discard_draft" : "apply_draft", {
      ...expected(project), draftId: project.draft.id, impactHash: project.draft.impactHash,
    })
  }, [mutate, project])

  const restore = async (versionId: string, direction?: "undo" | "redo") => {
    if (!project) return
    if (project.draft) { setError(label("applyFirst")); return }
    const next = await mutate("restore_version", { ...expected(project), versionId }, undefined, !direction)
    if (!next || !direction) return
    const id = project.head.id
    setUndoIds(ids => direction === "undo" ? ids.slice(0, -1) : [...ids, id])
    setRedoIds(ids => direction === "redo" ? ids.slice(0, -1) : [...ids, id])
  }
  const showComparison = async (versionId: string) => {
    if (!project) return
    try {
      const { version } = await call<{ version: Version }>(session, "get_project", { projectId: project.projectId, versionId })
      if (current.current?.head.id !== project.head.id) return
      setBefore(true)
      setCompare(version)
    } catch (error) { onError(error) }
  }

  const changeDirectory = (workspace: Workspace) => {
    invalidate()
    current.current = undefined
    setProject(undefined)
    setCatalog(blank)
    setError("")
    setSession(workspace)
  }
  return {
    session, catalog, project, job, pending, error, setError, onError, mutate, commit, open, preview, focus, setFocus,
    refresh, changeDirectory, compare, before, setBefore, showComparison, restore, undoIds, redoIds,
    cancel: () => job && void call(session, "cancel_job", { jobId: job.jobId, projectId: job.projectId }).catch(onError),
    stopCompare: () => setCompare(undefined),
  }
}
export type ProjectController = ReturnType<typeof useProject>
