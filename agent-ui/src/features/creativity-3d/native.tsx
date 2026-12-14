import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react"
import type RFB from "@novnc/novnc"
import { ArrowLeftIcon, EllipsisIcon, FocusIcon, HandIcon, KeyboardIcon, KeyboardOffIcon, LoaderCircleIcon, MouseIcon, SaveIcon, ScanIcon, ZoomInIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { configureSurface, disconnectSurface } from "@/features/workspace/rfb-surface"
import { cn } from "@/lib/utils"
import { engineName, requestId, socketUrl, type Native } from "./api"
import { nativeCall, nativeSessions, type ActionName } from "./native-api"
import { Action, Menu } from "./controls"
import { useLabels } from "./labels"
import type { ProjectController } from "./use-project"

const keys = { Shift: 0xffe1, Ctrl: 0xffe3, Alt: 0xffe9, Esc: 0xff1b, Enter: 0xff0d, Tab: 0xff09, Backspace: 0xff08 }
const modifiers = new Set(["Ctrl", "Alt", "Shift"])

export function ApplicationView({ initial, studio, active, compact, onExpand, onClose }: {
  initial: Native; studio: ProjectController; active: boolean; compact: boolean; onExpand?: () => () => void; onClose: () => void
}) {
  const { label } = useLabels()
  const [app, setApp] = useState(initial)
  const [attempt, setAttempt] = useState(0)
  const [suspended, setSuspended] = useState(false)
  const [status, setStatus] = useState<"connecting" | "connected" | "disconnected">("connecting")
  const [busy, setBusy] = useState(false)
  const [zoom, setZoom] = useState(false)
  const [keyboard, setKeyboard] = useState(false)
  const [middle, setMiddle] = useState(false)
  const [held, setHeld] = useState<string[]>([])
  const [failure, setFailure] = useState("")
  const [hidden, setHidden] = useState(document.hidden)
  const client = useRef<RFB | undefined>(undefined)
  const host = useRef<HTMLDivElement>(null)
  const changing = useRef(false)
  const pressed = useRef(new Set<keyof typeof keys>())
  const human = app.owner === "human"
  const current = useRef(app)
  current.current = app
  const enabled = active && !hidden
  const online = status === "connected" && !suspended
  const releaseKeys = useCallback(() => {
    for (const key of pressed.current) client.current?.sendKey(keys[key], null, false)
    pressed.current.clear()
    setHeld([])
    client.current?.blur()
  }, [])
  const error = useCallback((reason: unknown) => {
    setFailure(reason instanceof Error ? reason.message : String(reason))
  }, [])

  useEffect(() => {
    if (active) return onExpand?.()
  }, [onExpand, active])
  useEffect(() => {
    const change = () => { if (document.hidden) releaseKeys(); setHidden(document.hidden) }
    document.addEventListener("visibilitychange", change)
    window.addEventListener("blur", releaseKeys)
    return () => { document.removeEventListener("visibilitychange", change); window.removeEventListener("blur", releaseKeys) }
  }, [releaseKeys])

  const control = useCallback(async (action: ActionName) => {
    if (changing.current) return
    changing.current = true
    setBusy(true)
    setFailure("")
    releaseKeys()
    if (client.current) client.current.viewOnly = true
    const closing = action === "close" || action === "discard"
    try {
      const path = closing ? "" : action === "save" ? "/checkpoints" : "/control"
      const args = closing ? { discard: action === "discard" } : action === "save" ? { publish: true } : { action }
      const next = await nativeCall<Native>(current.current, path, { requestId: requestId(), ...args }, closing ? "DELETE" : "POST")
      if (!closing) { setApp(next); setMiddle(false); setKeyboard(false) }
      await studio.refresh()
      if (closing) onClose()
    } catch (reason) {
      error(reason)
      setStatus("disconnected")
      if (closing && String(reason).includes("NOT_FOUND")) { onClose(); void studio.refresh().catch(studio.onError) }
    } finally { changing.current = false; setBusy(false) }
  }, [studio, onClose, releaseKeys, error])

  const reconnect = useCallback(async () => {
    if (changing.current) return
    changing.current = true
    setBusy(true)
    setFailure("")
    try {
      const state = await nativeCall<Native>(current.current, "", {}, "GET")
      const next = state.owner === "human" ? await nativeCall<Native>(state, "/control", { action: "release", requestId: requestId() }) : state
      setApp(next)
      setMiddle(false)
      setKeyboard(false)
      setSuspended(false)
      setAttempt(n => n + 1)
    } catch (reason) {
      error(reason)
      setStatus("disconnected")
    } finally {
      changing.current = false
      setBusy(false)
    }
  }, [error])
  const previous = useRef(enabled)
  useEffect(() => {
    if (!enabled) {
      setSuspended(true)
      setStatus("disconnected")
    } else if (!previous.current) void reconnect()
    previous.current = enabled
  }, [enabled, reconnect])

  useEffect(() => {
    if (!enabled || suspended || !host.current) return
    const controller = new AbortController()
    const { signal } = controller
    const surface = document.createElement("div")
    surface.className = "size-full"
    host.current.append(surface)
    setStatus("connecting")
    let rfb: RFB | undefined
    let disconnected = false
    const lost = (reason?: unknown) => {
      if (signal.aborted || changing.current) return
      setStatus("disconnected")
      if (reason) error(reason)
      if (rfb) { rfb.blur(); rfb.viewOnly = true }
      surface.hidden = true
      setHeld([])
      pressed.current.clear()
    }
    const timer = window.setTimeout(() => {
      lost(new Error("Connection timed out"))
      controller.abort()
      if (rfb && !disconnected) { disconnected = true; disconnectSurface(rfb) }
    }, 15000)
    const connect = async () => {
      const RFB = (await import("@novnc/novnc")).default
      if (signal.aborted) return
      const { token, owner } = await nativeCall<Native & { token: string }>(app, "/attachments", {}, "POST", signal)
      if (signal.aborted) return
      const url = socketUrl(nativeSessions + "/" + app.id + "/stream")
      rfb = new RFB(surface, url, { wsProtocols: [token] })
      client.current = rfb
      configureSurface(rfb, owner !== "human", "transparent")
      rfb.addEventListener("connect", () => {
        if (signal.aborted) return
        clearTimeout(timer)
        const canvas = surface.querySelector("canvas")
        if (canvas) canvas.tabIndex = 0
        setStatus("connected")
        setFailure("")
      })
      rfb.addEventListener("disconnect", () => {
        disconnected = true
        clearTimeout(timer)
        if (client.current === rfb) client.current = undefined
        lost()
      })
      rfb.addEventListener("securityfailure", () => lost())
      rfb.addEventListener("credentialsrequired", () => lost())
    }
    void connect().catch(lost)
    return () => {
      controller.abort()
      clearTimeout(timer)
      releaseKeys()
      if (rfb && !disconnected) disconnectSurface(rfb)
      client.current = undefined
      surface.remove()
    }
  }, [enabled, suspended, app, attempt, error, releaseKeys])
  useEffect(() => {
    if (!online || !enabled || !human) return
    const timer = window.setInterval(() => {
      if (changing.current) return
      void nativeCall(app, "/control", { action: "renew", requestId: requestId() }).catch(reason => {
        if (changing.current || current.current !== app) return
        if (client.current) disconnectSurface(client.current)
        setStatus("disconnected")
        error(reason)
      })
    }, 10_000)
    return () => clearInterval(timer)
  }, [app, human, enabled, online, error])
  useEffect(() => {
    if (client.current) {
      client.current.scaleViewport = !zoom
      client.current.clipViewport = zoom
      client.current.dragViewport = zoom && !human
    }
  }, [zoom, human, online])

  function keypress(name: keyof typeof keys) {
    if (!human || !online) return
    if (modifiers.has(name)) {
      const down = !pressed.current.has(name)
      client.current?.sendKey(keys[name], null, down)
      if (down) pressed.current.add(name)
      else pressed.current.delete(name)
      setHeld([...pressed.current])
    } else client.current?.sendKey(keys[name], null)
  }
  const pointer = (event: PointerEvent<HTMLDivElement>) => {
    const canvas = host.current?.querySelector("canvas")
    if (!canvas || !middle || !online || !human) return
    event.preventDefault()
    event.stopPropagation()
    const down = event.type === "pointerdown"
    if (down) event.currentTarget.setPointerCapture(event.pointerId)
    const move = event.type === "pointermove"
    if (move && !event.buttons) return
    canvas.dispatchEvent(new MouseEvent(down ? "mousedown" : move ? "mousemove" : "mouseup", {
      clientX: event.clientX, clientY: event.clientY, button: 1, buttons: down || move ? 4 : 0, bubbles: true, cancelable: true,
    }))
  }
  const controls = <>
    <Action label={label(zoom ? "fit" : "scale")} icon={zoom ? ScanIcon : ZoomInIcon} onClick={() => setZoom(!zoom)} />
    {human && <>
      <Action label={label("middle")} icon={MouseIcon} selected={middle} onClick={() => setMiddle(!middle)} />
      <Action label={label("keyboard")} icon={KeyboardIcon} selected={keyboard} onClick={() => setKeyboard(!keyboard)} />
      <Action label={label("releaseFocus")} icon={KeyboardOffIcon} onClick={releaseKeys} />
    </>}
  </>
  return <section className="absolute inset-0 z-30 flex flex-col bg-background" data-native={status} data-owner={online ? app.owner : undefined}>
    <div className={cn("flex min-h-14 flex-wrap items-center gap-2 border-b px-3 py-2", compact && "gap-1 px-1")}>
      <Button variant="ghost" size="sm" disabled={busy} data-action="native-back" className="pointer-coarse:min-h-11" onClick={() => void control("close")}>
        <ArrowLeftIcon />{compact ? engineName(app.app) : label("back")}
      </Button>
      {!compact && <span className="h-4 border-l" />}
      <span className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <span className={cn("size-1.5 rounded-full", online ? "bg-status-success" : "bg-status-warning")} />
        {!compact && <span>{label(status)} · </span>}{(!compact || !human) && label(online && human ? "control" : "watch")}
      </span>
      <div className="flex-1" />
      {!compact && controls}
      {online && <Button size="sm" data-action="control" className="pointer-coarse:min-h-11" disabled={busy} onClick={() => void control(human ? "release" : "take")}>
        {busy ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <HandIcon />}{label(human ? "return" : "take")}
      </Button>}
      {!compact && human && <Button variant="outline" size="sm" disabled={busy || !online} data-action="native-save" onClick={() => void control("save")}>
        <SaveIcon />{label("save")}
      </Button>}
      <Menu label={label("more")} icon={EllipsisIcon} align="end" compact>
        {human && <DropdownMenuItem disabled={busy} onClick={() => void control("save")}>{label("save")}</DropdownMenuItem>}
        <DropdownMenuItem onClick={releaseKeys}><FocusIcon />{label("releaseFocus")}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={busy} onClick={() => { if (window.confirm(label("discardNative") + "?")) void control("discard") }}>{label("discardNative")}</DropdownMenuItem>
      </Menu>
    </div>
    <div className="relative min-h-0 flex-1 overflow-hidden bg-neutral-950 text-neutral-100">
      <div ref={host} className={cn("absolute inset-0", !online && "invisible")} />
      {middle && human && <div className="absolute inset-0 touch-none cursor-grab" onPointerDown={pointer} onPointerUp={pointer} onPointerMove={pointer} onPointerCancel={pointer} />}
      {(!online || failure) && <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 px-6 text-center text-sm">
        {status === "connecting" && <LoaderCircleIcon className="size-6 animate-spin motion-reduce:animate-none" />}
        <span>{label(status)}</span>
        {failure && <p role="alert" className="max-w-lg wrap-anywhere">{failure}</p>}
        {status === "disconnected" && <>
          <p className="text-xs opacity-70">{label("lastCheckpoint")} · v{studio.project?.head.revision} · {label("loss")}</p>
          <Button variant="secondary" data-action="reconnect" disabled={busy} onClick={() => void reconnect()}>{label("reconnect")}</Button>
        </>}
      </div>}
    </div>
    {compact && <div className="flex items-center justify-center gap-2 border-t px-3 py-1">{controls}</div>}
    {keyboard && human && <div className="flex flex-wrap items-center justify-center gap-1 border-t p-2">
      {(Object.keys(keys) as (keyof typeof keys)[]).map(key =>
        <Button variant={held.includes(key) ? "default" : "outline"} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" size="sm" key={key} onClick={() => keypress(key)}>{key}</Button>)}
      <Input className="max-w-40" aria-label={label("keyboard")} autoCapitalize="off" autoCorrect="off" onChange={event => {
        for (const char of event.target.value) {
          const code = char.codePointAt(0)!
          client.current?.sendKey(code <= 255 ? code : 0x1000000 + code, null)
        }
        event.target.value = ""
      }} />
    </div>}
  </section>
}
