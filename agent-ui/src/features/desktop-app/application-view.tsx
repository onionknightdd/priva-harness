import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import type RFB from "@novnc/novnc"
import { ArrowLeftIcon, EllipsisIcon, FocusIcon, HandIcon, KeyboardIcon, KeyboardOffIcon, LoaderCircleIcon, MouseIcon, SaveIcon, ScanIcon, XIcon, ZoomInIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { configureSurface, disconnectSurface } from "@/features/workspace/rfb-surface"
import { cn } from "@/lib/utils"
import { requestId, socketUrl } from "@/lib/runner-request"
import { Action, Menu } from "@/components/workspace-controls"
import { claim, nativeCall, nativeSessions, type ActionName, type Conversation, type DesktopApp } from "./api"
import type { StreamStatus } from "./context"
import { mirrorCanvas, useOnScreen, waitForPicture } from "./stream-surface"

const keys = { Shift: 0xffe1, Ctrl: 0xffe3, Alt: 0xffe9, Esc: 0xff1b, Enter: 0xff0d, Tab: 0xff09, Backspace: 0xff08 }
const modifiers = new Set(["Ctrl", "Alt", "Shift"])

export function ApplicationView({ initial, conversation, workspace, preview, previewActions, onClose, onStatus }: {
  initial: DesktopApp; conversation?: Conversation; workspace: HTMLDivElement | null; preview: HTMLCanvasElement | null
  previewActions: HTMLDivElement | null
  onClose: (app: DesktopApp, source: "preview" | "workspace") => void; onStatus: (status: StreamStatus) => void
}) {
  const { t } = useTranslation()
  const label = (key: string) => t("applicationControl." + key)
  const [compact, setCompact] = useState(true)
  const [saved, setSaved] = useState(false)
  const [mount] = useState(() => document.createElement("div"))
  const [lastFrame] = useState(() => {
    const canvas = document.createElement("canvas")
    canvas.className = "pointer-events-none absolute inset-0 size-full object-contain"
    canvas.setAttribute("aria-hidden", "true")
    return canvas
  })
  const remember = useCallback((source: HTMLCanvasElement | null) => {
    if (!source?.width || !source.height || source === lastFrame) return
    lastFrame.width = source.width
    lastFrame.height = source.height
    lastFrame.getContext("2d")?.drawImage(source, 0, 0)
  }, [lastFrame])
  const park = useRef<HTMLDivElement>(null)
  const visible = useRef(false)
  const previous = useRef<"unclaimed" | "preview" | "workspace">("unclaimed")
  const [app, setApp] = useState(initial)
  const [suspended, setSuspended] = useState(true)
  const [status, setStatus] = useState<StreamStatus>("connecting")
  const [busy, setBusy] = useState(false)
  const [previewClose, setPreviewClose] = useState<"idle" | "pending" | "failed">("idle")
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
  const previewVisible = useOnScreen(preview)
  const viewer = workspace ? "watch" : previewVisible ? "preview" : null
  const [retained, retain] = useState<"preview" | "watch" | null>(null)
  // Sidebar transitions can unmount the summary before the tab mounts.
  // Only a read-only connection can span that gap.
  useEffect(() => {
    if (human || hidden) { retain(null); return }
    if (viewer) { retain(viewer); return }
    const timeout = window.setTimeout(() => retain(null), 500)
    return () => clearTimeout(timeout)
  }, [viewer, human, hidden])
  const enabled = !!(viewer || retained && !human) && !hidden
  const canControl = Boolean(workspace) && !hidden
  const mode = human ? canControl ? "input" : null : viewer ?? retained
  const streaming = enabled && !!mode
  const [connectedMode, setConnectedMode] = useState<typeof mode>(null)
  useLayoutEffect(() => {
    visible.current = canControl
    return () => { visible.current = false }
  }, [canControl])
  const online = status === "connected" && !suspended && mode === connectedMode && streaming
  const releaseKeys = useCallback(() => {
    for (const key of pressed.current) client.current?.sendKey(keys[key], null, false)
    pressed.current.clear()
    setHeld([])
    client.current?.blur()
  }, [])
  const error = useCallback((reason: unknown) => {
    setFailure(reason instanceof Error ? reason.message : String(reason))
  }, [])

  // Keep one decoder alive across the two surfaces. The preview is only a
  // bitmap copy. No noVNC input listeners are ever mounted in the summary.
  useLayoutEffect(() => {
    const target = workspace ? host.current : park.current
    mount.className = "relative size-full"
    target?.append(mount)
    if (!workspace) return
    const resize = () => setCompact(workspace.clientWidth < 740)
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(workspace)
    return () => observer.disconnect()
  }, [workspace, mount])
  useEffect(() => onStatus(status), [status, onStatus])
  useEffect(() => {
    if (!preview || !online || !previewVisible) return
    const canvas = mount.querySelector("canvas")
    if (canvas) return mirrorCanvas(canvas, preview)
  }, [preview, online, previewVisible, mount, connectedMode])
  useEffect(() => {
    const change = () => { if (document.hidden) releaseKeys(); setHidden(document.hidden) }
    document.addEventListener("visibilitychange", change)
    window.addEventListener("blur", releaseKeys)
    return () => { document.removeEventListener("visibilitychange", change); window.removeEventListener("blur", releaseKeys) }
  }, [releaseKeys])

  const control = useCallback(async (action: ActionName | "closePreview") => {
    const source = action === "closePreview" ? "preview" : "workspace"
    if (changing.current || (source === "workspace" && !visible.current)) return
    changing.current = true
    setBusy(true)
    setPreviewClose(source === "preview" ? "pending" : "idle")
    setFailure("")
    releaseKeys()
    remember(mount.querySelector("canvas"))
    if (client.current) client.current.viewOnly = true
    const closing = action === "close" || action === "discard" || action === "closePreview"
    try {
      const path = closing ? "" : action === "save" ? "/checkpoints" : "/control"
      const args = closing ? { discard: action === "discard" } : action === "save" ? { publish: true } : { action }
      const next = await nativeCall<DesktopApp>(current.current, path, { requestId: requestId(), ...args }, closing ? "DELETE" : "POST")
      if (closing) { onClose(current.current, source); return }
      if (next.owner === "human" && !visible.current) {
        const released = await nativeCall<DesktopApp>(next, "/control", { requestId: requestId(), action: "release" })
        setApp(released)
        return
      }
      setSaved(action === "save")
      setApp(next)
      setMiddle(false)
      setKeyboard(false)
    } catch (reason) {
      if (action === "take" && String(reason).includes("BUSY")) {
        setFailure("BUSY")
        return
      }
      error(reason)
      setStatus("disconnected")
      if (closing && String(reason).includes("NOT_FOUND")) onClose(current.current, source)
      else if (source === "preview") {
        // The save check can reject a close after revoking the old epoch.
        // Reclaim before attaching either the preview or Workspace.
        previous.current = "unclaimed"
        setSuspended(true)
        setPreviewClose("failed")
      }
    } finally { changing.current = false; setBusy(false) }
  }, [onClose, releaseKeys, error, remember, mount])

  const claiming = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => {
    previous.current = "unclaimed"
    if (claiming.current) {
      claiming.current.abort()
      claiming.current = undefined
      changing.current = false
    }
  }, [])
  const reconnect = useCallback(async () => {
    if (changing.current) return
    changing.current = true
    setBusy(true)
    setFailure("")
    const controller = new AbortController()
    claiming.current = controller
    const { signal } = controller
    try {
      const [, state] = await Promise.all([
        import("@novnc/novnc"),
        conversation ? claim(current.current, conversation, signal)
          : nativeCall<DesktopApp>(current.current, "", {}, "GET", signal),
      ])
      if (signal.aborted) return
      const next = state.owner === "human" ? await nativeCall<DesktopApp>(state, "/control", { action: "release", requestId: requestId() }) : state
      if (signal.aborted) return
      setApp(next)
      setMiddle(false)
      setKeyboard(false)
      setSuspended(false)
    } catch (reason) {
      if (!signal.aborted) {
        error(reason)
        setStatus("disconnected")
      }
    } finally {
      if (claiming.current === controller) {
        claiming.current = undefined
        changing.current = false
        setBusy(false)
      }
    }
  }, [conversation, error])
  useEffect(() => {
    if (!enabled) {
      claiming.current?.abort()
      setSuspended(true)
      setStatus("disconnected")
      previous.current = "unclaimed"
    } else if (!busy) {
      const last = previous.current
      previous.current = canControl ? "workspace" : "preview"
      if (last === "unclaimed" || last === "workspace" && human && !canControl) void reconnect()
    }
  }, [enabled, canControl, busy, human, reconnect])

  // The read-only thumbnail has no reconnect control. Retry a dropped
  // transport while it is visible, without ever reacquiring input.
  const retries = useRef(0)
  useEffect(() => {
    if (!enabled || viewer !== "preview" || status === "connected") { retries.current = 0; return }
    if (busy || human || status !== "disconnected" || retries.current >= 3 ||
        /BUSY|FORBIDDEN|NOT_FOUND/.test(failure)) return
    const timer = window.setTimeout(() => {
      ++retries.current
      void reconnect()
    }, 1000 * 2 ** retries.current)
    return () => clearTimeout(timer)
  }, [enabled, viewer, status, busy, human, failure, reconnect])

  useEffect(() => {
    if (!streaming || suspended || !mode) return
    const controller = new AbortController()
    const { signal } = controller
    const surface = document.createElement("div")
    surface.className = "invisible size-full"
    surface.inert = true
    mount.append(lastFrame, surface)
    setConnectedMode(null)
    setStatus("connecting")
    let stopPaint: (() => void) | undefined
    let ready = false
    let rfb: RFB | undefined
    let disconnected = false
    const lost = (reason?: unknown) => {
      if (signal.aborted || changing.current) return
      clearTimeout(timer)
      stopPaint?.()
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
      const { token } = await nativeCall<DesktopApp & { token: string }>(app, "/attachments", { mode }, "POST", signal)
      if (signal.aborted) return
      const url = socketUrl(nativeSessions + "/" + app.id + "/stream")
      rfb = new RFB(surface, url, { wsProtocols: [token] })
      client.current = rfb
      configureSurface(rfb, true, "transparent")
      rfb.addEventListener("connect", () => {
        if (signal.aborted) return
        const canvas = surface.querySelector("canvas")
        if (!canvas) return
        canvas.tabIndex = -1
        stopPaint = waitForPicture(canvas, () => {
          if (signal.aborted || !rfb || disconnected) return
          clearTimeout(timer)
          ready = true
          lastFrame.remove()
          surface.classList.remove("invisible")
          const input = mode === "input" && visible.current && !changing.current
          // A view-only Workspace still allows local panning at 1:1 zoom.
          surface.inert = mode === "preview"
          canvas.tabIndex = input ? 0 : -1
          rfb.viewOnly = !input
          setConnectedMode(mode)
          setStatus("connected")
          setFailure("")
        })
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
      stopPaint?.()
      if (ready && !disconnected) remember(surface.querySelector("canvas"))
      releaseKeys()
      if (rfb && !disconnected) disconnectSurface(rfb)
      client.current = undefined
      surface.remove()
    }
  }, [streaming, mode, mount, suspended, app, error, releaseKeys, remember, lastFrame])
  useEffect(() => {
    if (!online || !canControl || !human) return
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
  }, [app, human, canControl, online, error])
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
  const saveLabel = label(app.file ? "saveFile" : "save")
  const canSave = Boolean(app.file || app.projectId)
  return <>
    <div ref={park} inert aria-hidden="true" className="pointer-events-none invisible fixed top-0 -left-[1500px] h-[800px] w-[1280px]" />
    {previewActions && createPortal(<>
      <div className="absolute top-0 right-0 flex h-[33px] items-center max-md:h-11 pointer-coarse:h-11">
        <Action id="preview-close" disabled={busy || suspended} onClick={() => void control("closePreview")}
          label={label(previewClose === "pending" ? "closing" : "close")}
          icon={previewClose === "pending" ? LoaderCircleIcon : XIcon}
          className={cn("size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive max-md:size-11",
            previewClose === "pending" && "motion-safe:[&_svg]:animate-spin")} />
      </div>
      {previewClose === "failed" && <p role="alert" className="px-2 pt-1 text-xs text-destructive">{label("closeFailed")}</p>}
    </>, previewActions)}
    {workspace && createPortal(<section className="absolute inset-0 z-30 flex flex-col bg-background" data-native={status} data-owner={online ? app.owner : undefined}>
    <div className={cn("flex min-h-14 flex-wrap items-center gap-2 border-b px-3 py-2", compact && "gap-1 px-1")}>
      <Button variant="ghost" size="sm" disabled={busy} data-action="native-back" aria-label={label(app.projectId ? "back" : "close")} className="pointer-coarse:min-h-11" onClick={() => void control("close")}>
        <ArrowLeftIcon />{compact ? app.name : label(app.projectId ? "back" : "close")}
      </Button>
      {!compact && <><span className="h-4 border-l" /><span className="max-w-44 truncate text-sm font-medium">{app.name}{app.file && " · " + app.file}</span></>}
      <span className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <span className={cn("size-1.5 rounded-full", online ? "bg-status-success" : "bg-status-warning")} />
        {!compact && <span>{label(status)} · </span>}{(!compact || !human) && label(online && human ? "control" : "watch")}
      </span>
      <div className="flex-1" />
      {!compact && controls}
      {online && <Button size="sm" data-action="control" className="pointer-coarse:min-h-11" disabled={busy} onClick={() => void control(human ? "release" : "take")}>
        {busy ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <HandIcon />}{label(human ? "return" : "take")}
      </Button>}
      {!compact && canSave && (human || app.file) && <Button variant="outline" size="sm" disabled={busy || !online} data-action="native-save" onClick={() => void control("save")}>
        <SaveIcon />{saveLabel}
      </Button>}
      <Menu label={label("more")} icon={EllipsisIcon} align="end" compact>
        {canSave && (human || app.file) && <DropdownMenuItem disabled={busy} onClick={() => void control("save")}>{saveLabel}</DropdownMenuItem>}
        <DropdownMenuItem onClick={releaseKeys}><FocusIcon />{label("releaseFocus")}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={busy} onClick={() => { if (window.confirm(label("discardNative") + "?")) void control("discard") }}>{label("discardNative")}</DropdownMenuItem>
      </Menu>
    </div>
    {!app.projectId && <p className="border-b px-3 py-1.5 text-xs text-muted-foreground" role="status">
      {app.file ? label(saved ? "saved" : "fileHint") : label("scratch")}
    </p>}
    <div className="relative min-h-0 flex-1 overflow-hidden bg-neutral-950 text-neutral-100">
      <div ref={host} inert={!online || busy} className="absolute inset-0" />
      {middle && human && <div className="absolute inset-0 touch-none cursor-grab" onPointerDown={pointer} onPointerUp={pointer} onPointerMove={pointer} onPointerCancel={pointer} />}
      {failure === "BUSY" && online && <p role="status" className="pointer-events-none absolute inset-x-0 top-0 bg-background/90 p-2 text-center text-sm text-foreground">{label("busy")}</p>}
      {!online && <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 bg-neutral-950/50 px-6 text-center text-sm">
        {status === "connecting" && <LoaderCircleIcon className="size-6 animate-spin motion-reduce:animate-none" />}
        <span>{label(status)}</span>
        {failure && <p role="alert" className="max-w-lg wrap-anywhere">{failure}</p>}
        {status === "disconnected" && <>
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
  </section>, workspace)}
  </>
}
