import { useState } from "react"
import { useTranslation } from "react-i18next"
import { ChevronUpIcon, CircleAlertIcon, DownloadIcon, FileVideoIcon, LoaderCircleIcon, PlayIcon, RotateCwIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TooltipHint } from "@/components/ui/tooltip"
import { exportActive, outputURL, type Job, type Session, type Version } from "./api"

function timestamp(time: number, language: string) {
  return new Date(time).toLocaleString(language, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })
}

const historyLabels: Record<string, string> = {
  "Initial project": "initial",
  "Changed outside the app": "synced",
  "Add timeline asset": "addedAsset",
  "Agent source edit": "agentEdit",
  "Add captions": "addedCaptions",
  "Change canvas framing": "changedCanvas",
}

export function VersionRow({ item, busy, onRestore }: { item: Version; busy: boolean; onRestore: () => void }) {
  const { t, i18n } = useTranslation()
  const key = item.summary && Object.hasOwn(historyLabels, item.summary) && historyLabels[item.summary]
  return <div className="flex items-center gap-3 py-3">
    <span className="min-w-9 rounded-md bg-muted px-1.5 py-1 text-center text-xs font-medium tabular-nums">v{item.versionNumber}</span>
    <div className="grid min-w-0 flex-1 gap-1">
      <span className="line-clamp-2 text-sm wrap-anywhere" title={item.summary}>
        {key ? t("workspace.motion." + key) : item.summary || t("workspace.motion.edited")}
      </span>
      <span className="text-xs text-muted-foreground">{timestamp(item.createdAt, i18n.language)}</span>
    </div>
    {item.isCurrent ? <span className="text-xs font-medium">{t("workspace.motion.current")}</span>
      : <Button size="sm" variant="outline" disabled={!item.restorable || busy} onClick={onRestore}>
        {t(item.restorable ? "workspace.motion.restore" : "workspace.motion.unavailable")}
      </Button>}
  </div>
}

export function ExportRecords({ jobs, session, projectId, busy, onCancel, onRetry }: {
  jobs: Job[]
  session: Session
  projectId: string
  busy: boolean
  onCancel: (job: Job) => void
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const [playingId, setPlayingId] = useState<string>()
  if (!jobs.length) return <div className="grid justify-items-center gap-3 py-8 text-sm text-muted-foreground">
    <FileVideoIcon className="size-7" />{t("workspace.motion.noExports")}
  </div>
  return <div className="divide-y">
    {jobs.map(job => <ExportRow key={job.id} job={job} session={session} projectId={projectId}
      playing={playingId === job.id} onToggle={() => setPlayingId(playingId === job.id ? undefined : job.id)}
      busy={busy || (job.state === "failed" && exportActive(jobs[0]))} onCancel={() => onCancel(job)} onRetry={onRetry} />)}
  </div>
}

function ExportRow({ job, session, projectId, playing, onToggle, busy, onCancel, onRetry }: {
  job: Job
  session: Session
  projectId: string
  playing: boolean
  onToggle: () => void
  busy: boolean
  onCancel: () => void
  onRetry: () => void
}) {
  const { t, i18n } = useTranslation()
  const label = (key: string) => t("workspace.motion." + key)
  const toggleLabel = label(playing ? "closePreview" : "play")
  const src = outputURL(session, projectId, job.id)
  const active = exportActive(job)
  const status = job.state === "running" ? label(job.stage === "verifying" ? "verifying" : "rendering")
    : job.state === "pending" ? label("queued") : job.state === "completed" ? job.outputName : label(job.state)
  return <div className="grid gap-2 py-3">
    <div className="flex min-w-0 items-center gap-2">
      {active ? <LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" />
        : job.state === "failed" ? <CircleAlertIcon className="size-4 text-destructive" /> : <FileVideoIcon className="size-4 text-muted-foreground" />}
      <div className="grid min-w-0 flex-1 gap-1">
        <span className="truncate text-sm" title={status}>{status}</span>
        <span className="text-xs text-muted-foreground">{timestamp(job.createdAt, i18n.language)}</span>
      </div>
      {active && <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy || job.state === "cancelling"}><XIcon />{label("cancel")}</Button>}
      {job.state === "failed" && <Button size="sm" variant="outline" onClick={onRetry} disabled={busy}><RotateCwIcon />{label("retry")}</Button>}
      {job.state === "completed" && <>
        <TooltipHint content={toggleLabel}><Button size="icon-sm" variant="ghost" aria-label={toggleLabel}
          aria-expanded={playing} onClick={onToggle}>{playing ? <ChevronUpIcon /> : <PlayIcon />}</Button></TooltipHint>
        <TooltipHint content={label("download")}><Button render={<a href={src + "&download=1"} download />} nativeButton={false}
          aria-label={label("download")} size="icon-sm" variant="outline"><DownloadIcon /></Button></TooltipHint>
      </>}
    </div>
    {job.state === "failed" && <p className="text-xs wrap-anywhere text-destructive">{job.error}</p>}
    {playing && <video controls autoPlay playsInline className="max-h-[48dvh] w-full rounded-lg" src={src} />}
  </div>
}
