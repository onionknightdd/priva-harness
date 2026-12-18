import * as React from "react"
import { Slider } from "@base-ui/react/slider"
import { DownloadIcon, FileVideoIcon, LoaderCircleIcon, MaximizeIcon, MinimizeIcon, PauseIcon, PlayIcon, RotateCcwIcon, Volume2Icon, VolumeXIcon } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { TooltipHint } from "@/components/ui/tooltip"
import type { PreviewFile } from "@/features/files/model/file.types"

export type VideoPosition = { revision?: string; time: number; volume: number; muted: boolean }

function clock(seconds: number) {
  const hours = Math.floor(seconds / 3600)
  const two = (value: number) => String(Math.floor(value) % 60).padStart(2, "0")
  return (hours ? hours + ":" : "") + two(seconds / 60) + ":" + two(seconds)
}

function VideoButton({ label, children, onClick }: { label: string; children: React.ReactNode; onClick: () => void }) {
  return <TooltipHint content={label}>
    <Button variant="ghost" size="icon-sm" className="pointer-coarse:size-9" aria-label={label} onClick={onClick}>
      {children}
    </Button>
  </TooltipHint>
}

function VideoSlider({ label, value, max, onChange, volume = false }: {
  label: string
  value: number
  max: number
  onChange: (value: number) => void
  volume?: boolean
}) {
  return <Slider.Root className={volume ? "hidden w-16 @min-[500px]/video:block" : "min-w-0 flex-1 px-1"}
    disabled={!max} min={0} max={max || 1} value={value} step={volume ? 0.05 : 0.1} largeStep={volume ? 0.2 : 5}
    onValueChange={onChange}>
    <Slider.Control className="flex h-8 cursor-pointer touch-none items-center select-none pointer-coarse:h-9">
      <Slider.Track className="relative h-1 w-full rounded-full bg-muted-foreground/20">
        <Slider.Indicator className="rounded-full bg-primary" />
        <Slider.Thumb aria-label={label} aria-valuetext={volume ? Math.round(value * 100) + "%" : clock(value) + " / " + clock(max)}
          className="size-3 rounded-full border border-primary bg-background shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-4" />
      </Slider.Track>
    </Slider.Control>
  </Slider.Root>
}

type InlineVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }

export default function VideoRenderer({ file: { id, name, revision }, source, active = true, positions }: {
  file: Pick<PreviewFile, "id" | "name" | "revision">
  source: string
  active?: boolean
  positions: Map<string, VideoPosition>
}) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  const player = React.useRef<HTMLDivElement>(null)
  const media = React.useRef<InlineVideo>(null)
  const [playing, setPlaying] = React.useState(false)
  const [waiting, setWaiting] = React.useState(true)
  const [time, setTime] = React.useState(0)
  const [duration, setDuration] = React.useState(0)
  const [volume, setVolume] = React.useState(1)
  const [fullscreen, setFullscreen] = React.useState(false)
  const [failure, setFailure] = React.useState<"network" | "decode" | "unsupported">()
  const [notice, setNotice] = React.useState<"blocked" | "fullscreenFailed">()

  React.useLayoutEffect(() => {
    const video = media.current
    if (!video) return
    video.src = source
    return () => {
      video.pause()
      if (video.readyState >= video.HAVE_METADATA) {
        positions.set(id, { revision, time: video.ended ? 0 : video.currentTime, muted: video.muted, volume: video.volume })
      }
      // Release the decoder and cancel outstanding Range requests when switching files.
      video.removeAttribute("src")
      video.load()
    }
  }, [id, positions, revision, source, failure])

  React.useLayoutEffect(() => {
    if (!active) media.current?.pause()
  }, [active])

  React.useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === player.current)
    document.addEventListener("fullscreenchange", update)
    return () => document.removeEventListener("fullscreenchange", update)
  }, [])

  React.useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(undefined), 3000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const onMetadata = (video: HTMLVideoElement) => {
    if (!video.videoWidth) {
      setFailure("unsupported")
      return
    }
    const previous = positions.get(id)
    if (previous && previous.revision === revision) {
      video.volume = previous.volume
      video.muted = previous.muted
      if (previous.time < video.duration) video.currentTime = previous.time
    }
    setTime(video.currentTime)
    setPlaying(!video.paused)
    setWaiting(false)
  }

  const togglePlayback = async () => {
    const video = media.current
    if (!video || !active) return
    if (!video.paused) return video.pause()
    try {
      await video.play()
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      if (error instanceof DOMException && error.name === "NotAllowedError") setNotice("blocked")
      else if (!video.error) setFailure("unsupported")
    }
  }
  const toggleFullscreen = async () => {
    const container = player.current
    const video = media.current
    if (!container || !video) return
    try {
      if (document.fullscreenElement === container) await document.exitFullscreen()
      else if (document.fullscreenEnabled) await container.requestFullscreen()
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen()
      else setNotice("fullscreenFailed")
    } catch {
      setNotice("fullscreenFailed")
    }
  }
  const seek = (seconds: number) => {
    if (!media.current || !duration) return
    media.current.currentTime = Math.min(duration, Math.max(0, seconds))
    setTime(media.current.currentTime)
  }
  const toggleMute = () => {
    const video = media.current
    if (!video) return
    if (!video.volume) video.volume = 1
    video.muted = volume > 0
  }
  const adjustVolume = (value: number) => {
    const video = media.current
    if (!video) return
    video.volume = value
    video.muted = false
  }
  const handleKey = (event: React.KeyboardEvent) => {
    const video = media.current
    if (!video || event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLInputElement) return
    switch (event.key.toLowerCase()) {
      case "k": void togglePlayback(); break
      case "arrowleft": seek(video.currentTime - 5); break
      case "arrowright": seek(video.currentTime + 5); break
      case "m": toggleMute(); break
      case "f": void toggleFullscreen(); break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  const replay = duration > 0 && time >= duration
  const Play = playing ? PauseIcon : replay ? RotateCcwIcon : PlayIcon
  const playLabel = t(playing ? "filePreview.video.pause" : replay ? "filePreview.video.replay" : "filePreview.video.play")
  const canFullscreen = typeof document !== "undefined" && (document.fullscreenEnabled || "webkitEnterFullscreen" in HTMLVideoElement.prototype)

  return <div ref={player} data-video-preview="" role="group" aria-label={name}
    className="@container/video flex size-full min-h-0 flex-col items-center bg-muted/30 fullscreen:bg-black"
    onKeyDown={failure ? undefined : handleKey}>
    {failure ? <div role="alert" className="flex size-full flex-col items-center justify-center gap-3 overflow-auto bg-card p-4 text-center">
      <FileVideoIcon className="size-6 shrink-0 text-muted-foreground" />
      <div className="space-y-1">
        <p className="text-sm font-medium">{t("filePreview.video.unavailable")}</p>
        <p className="max-w-sm text-xs leading-5 text-muted-foreground">{t(`filePreview.video.${failure}`)}</p>
      </div>
      <Button variant="outline" size="sm" nativeButton={false} render={<a href={source} download={name.split("/").at(-1)} />}>
        <DownloadIcon />{t("filePreview.download")}
      </Button>
    </div> : <>
      <button type="button" tabIndex={-1} aria-label={playLabel} onClick={togglePlayback}
        className="relative flex min-h-0 w-full flex-1 cursor-pointer items-center justify-center">
        <video ref={media} playsInline preload="metadata" aria-label={name} className="absolute inset-0 size-full object-contain"
          onDurationChange={({ currentTarget: video }) => setDuration(Number.isFinite(video.duration) ? video.duration : 0)}
          onLoadedMetadata={event => onMetadata(event.currentTarget)}
          onTimeUpdate={({ currentTarget: video }) => setTime(video.currentTime)}
          onVolumeChange={({ currentTarget: video }) => setVolume(video.muted ? 0 : video.volume)}
          onPlay={({ currentTarget: video }) => { if (active) setPlaying(true); else video.pause() }}
          onPause={() => { setPlaying(false); setWaiting(false) }}
          onWaiting={() => setWaiting(true)}
          onPlaying={() => setWaiting(false)}
          onError={({ currentTarget: { error } }) => {
            if (error && error.code !== MediaError.MEDIA_ERR_ABORTED) {
              setFailure(error.code === MediaError.MEDIA_ERR_NETWORK ? "network" : error.code === MediaError.MEDIA_ERR_DECODE ? "decode" : "unsupported")
            }
          }} />
        <motion.span aria-hidden className="relative flex size-12 items-center justify-center rounded-full border border-border/60 bg-background/90 text-foreground shadow-sm backdrop-blur-sm"
          initial={false} animate={{ opacity: waiting || !playing ? 1 : 0 }} transition={{ duration: reducedMotion ? 0 : 0.15 }}>
          {waiting ? <LoaderCircleIcon className="size-5 motion-safe:animate-spin" /> : <Play className="size-5" />}
        </motion.span>
        {waiting && <span role="status" className="sr-only">{t("filePreview.video.loading")}</span>}
        {notice && <span role="status" className="absolute bottom-2 rounded-lg bg-background/95 px-3 py-2 text-xs shadow-sm">{t(`filePreview.video.${notice}`)}</span>}
      </button>
      <div data-video-controls="" className="m-2 flex w-[calc(100%-1rem)] max-w-3xl shrink-0 items-center gap-2 rounded-xl border bg-background/95 p-1 text-foreground shadow-sm @min-[500px]/video:my-3">
        <VideoButton label={playLabel} onClick={togglePlayback}><Play /></VideoButton>
        <span className="text-xs tabular-nums">{clock(time)}</span>
        <VideoSlider label={t("filePreview.video.seek")} value={time} max={duration} onChange={seek} />
        <span className="hidden text-xs text-muted-foreground tabular-nums @min-[400px]/video:inline">{duration ? clock(duration) : "--:--"}</span>
        <div className="hidden items-center gap-1 @min-[400px]/video:flex">
          <VideoButton label={t(volume ? "filePreview.video.mute" : "filePreview.video.unmute")} onClick={toggleMute}>
            {volume ? <Volume2Icon /> : <VolumeXIcon />}
          </VideoButton>
          <VideoSlider label={t("filePreview.video.volume")} value={volume} max={1} volume onChange={adjustVolume} />
        </div>
        {canFullscreen && <VideoButton label={t(fullscreen ? "filePreview.video.exitFullscreen" : "filePreview.video.fullscreen")} onClick={toggleFullscreen}>
          {fullscreen ? <MinimizeIcon /> : <MaximizeIcon />}
        </VideoButton>}
      </div>
    </>}
  </div>
}
