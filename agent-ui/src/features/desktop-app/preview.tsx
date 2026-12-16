import { useContext, useEffect, useRef, useState, type Ref } from "react"
import { ArrowUpRightIcon, MonitorIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { connectComputer } from "@/features/workspace/computer-connection"
import { useOpenWorkspaceTab } from "@/features/workspace/workspace-files-context"
import { DesktopAppContext, useDesktopApp, type StreamStatus } from "./context"
import { ApplicationControlIcon } from "./application-control-icon"
import { mirrorCanvas, useOnScreen } from "./stream-surface"

type Navigation = { onNavigate: (action: () => void) => void }

function StreamPreview({ name, computer, status, open, canvas, actions }: {
  name: string; computer?: boolean; status: StreamStatus; open: () => void; canvas: Ref<HTMLCanvasElement>; actions?: Ref<HTMLDivElement>
}) {
  const { t } = useTranslation()
  const Icon = computer ? MonitorIcon : ApplicationControlIcon
  return <div className="relative" data-slot={computer ? "computer-preview" : "desktop-app-preview"}>
    <button type="button" aria-label={t("applicationControl.open", { name })} onClick={open}
      className="group flex w-full flex-col gap-1.5 rounded-lg px-2 pb-1 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
      <span className={cn("flex min-h-[33px] w-full items-center gap-2.5 text-[13px] font-medium max-md:min-h-11",
        actions && "pr-8 max-md:pr-11 pointer-coarse:min-h-11 pointer-coarse:pr-11")}>
        <Icon className="size-[17px] shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="text-xs font-normal text-muted-foreground">{t("applicationControl.watch")}</span>
        <ArrowUpRightIcon className="size-3.5 text-muted-foreground group-hover:text-foreground" />
      </span>
      <span className="pointer-events-none relative block w-full overflow-hidden rounded-md bg-neutral-950 ring-1 ring-border">
        <canvas ref={canvas} width={512} height={computer ? 288 : 320} aria-hidden="true" className="block h-auto w-full" />
        {status !== "connected" && <span className="absolute inset-0 grid place-items-center bg-neutral-950/50 text-xs text-neutral-200">
          {t("applicationControl." + status)}
        </span>}
      </span>
    </button>
    {actions && <div ref={actions} />}
  </div>
}

export function DesktopAppPreview({ onNavigate }: Navigation) {
  const stream = useContext(DesktopAppContext)
  if (!stream?.app) return null
  const { app, status, show, preview, previewActions } = stream
  return <StreamPreview key={app.id} name={app.name} status={status} open={() => onNavigate(show)} canvas={preview} actions={previewActions} />
}

export function ComputerPreview({ onNavigate }: Navigation) {
  const { t } = useTranslation()
  const open = useOpenWorkspaceTab()
  const { computerSurface } = useDesktopApp()
  const [preview, setPreview] = useState<HTMLCanvasElement | null>(null)
  const visible = useOnScreen(preview)
  const [status, setStatus] = useState<StreamStatus>("connecting")
  const park = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const target = park.current
    if (!preview || !target || !visible) return
    let disconnect: (() => void) | undefined
    let stopMirror: (() => void) | undefined
    function stop() {
      stopMirror?.()
      disconnect?.()
    }
    const sync = () => {
      stop()
      if (document.hidden) return
      const mirror = (source: HTMLElement) => {
        const canvas = source.querySelector("canvas")
        if (canvas) stopMirror = mirrorCanvas(canvas, preview)
        setStatus(canvas ? "connected" : "disconnected")
      }
      if (computerSurface) return mirror(computerSurface)
      disconnect = connectComputer(target, state => {
        stopMirror?.()
        if (state === "connected") mirror(target)
        else setStatus(state === "connecting" ? state : "disconnected")
      }, undefined, true)
    }
    sync()
    document.addEventListener("visibilitychange", sync)
    return () => {
      document.removeEventListener("visibilitychange", sync)
      stop()
    }
  }, [visible, preview, computerSurface])

  return <>
    <div aria-hidden inert className="pointer-events-none invisible fixed top-0 -left-[600px] h-[288px] w-[512px]" ref={park} />
    <StreamPreview computer name={t("workspace.home.computer")} canvas={setPreview} status={status}
      open={() => onNavigate(() => open("computer"))} />
  </>
}
