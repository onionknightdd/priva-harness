import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Lightbox } from "@/components/interior/lightbox"
import { Button } from "@/components/ui/button"
import { getDownloadUrl } from "@/lib/api/sandbox-files"
import { focusRing } from "@/lib/surfaces"
import { cn } from "@/lib/utils"

type ImageToolPreviewProps = ({ path: string; src?: never } | { src: string; path?: never }) & {
  alt: string
  className?: string
  variant?: "default" | "strip" | "message"
}

export function ImageToolPreview(props: ImageToolPreviewProps) {
  return <ImagePreview key={props.path ?? props.src} {...props} />
}

function ImagePreview({ path, src: source, alt, className, variant = "default" }: ImageToolPreviewProps) {
  const { t } = useTranslation()
  const originRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<"loading" | "ready" | "error">("loading")
  const [attempt, setAttempt] = useState(0)
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>()
  const src = source ?? `${getDownloadUrl(path)}${attempt ? `&retry=${attempt}` : ""}`
  const message = variant === "message"
  const strip = variant === "strip"

  if (state === "error") {
    return (
      <span className={cn("flex h-64 min-w-0 flex-col items-center justify-center gap-3 rounded-lg border border-border bg-muted/20 p-4", message && "h-auto items-start text-left", strip && "h-20 w-44 gap-1 p-1 text-xs", className)}>
        <span role="alert" className="max-w-full text-sm wrap-anywhere text-muted-foreground">{message ? t("richReply.imageError") : t("agentMessage.imageTools.loadFailed")}{message && alt && " · " + alt}</span>
        <Button variant="outline" size="sm" onClick={() => {
          setAttempt((value) => value + 1)
          setState("loading")
        }}>{t("agentMessage.imageTools.retryPreview")}</Button>
      </span>
    )
  }

  return (
    <>
      <button
        ref={originRef}
        type="button"
        aria-label={t("toolCard.viewNamedImage", { name: alt })}
        aria-busy={state === "loading"}
        disabled={state !== "ready"}
        onClick={() => setOpen(true)}
        className={cn(
          "relative flex h-64 max-w-full min-w-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/20 outline-none enabled:cursor-zoom-in enabled:hover:border-ring",
          state === "ready" ? "w-fit" : "w-full",
          message && "inline-flex h-auto align-middle",
          message && state === "loading" && "min-h-24",
          strip && "h-20 max-w-none shrink-0 border-0 p-0 after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-border",
          strip && state === "loading" && "w-28",
          "transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none",
          focusRing,
          className
        )}
      >
        {state === "loading" ? (
          <span data-slot="skeleton" className="absolute animate-pulse bg-muted inset-0 size-full rounded-none motion-reduce:animate-none">
            <span className="sr-only">{t("agentMessage.imageTools.loading")}</span>
          </span>
        ) : null}
        <img
          key={attempt}
          referrerPolicy="no-referrer"
          src={src}
          alt={alt}
          draggable={false}
          className={cn("block h-auto max-h-full w-auto max-w-full object-contain transition-opacity duration-150 motion-reduce:transition-none",
            message && "max-h-[min(60dvh,32rem)]", strip && "h-full max-w-none shrink-0", state === "ready" ? "opacity-100" : "opacity-0")}
          onLoad={(event) => {
            setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
            setState("ready")
          }}
          onError={() => setState("error")}
        />
      </button>
      <Lightbox
        open={open}
        edgeToEdge={strip}
        onClose={() => setOpen(false)}
        originRef={originRef}
        src={src}
        alt={alt}
        caption={alt}
        width={dimensions?.width}
        height={dimensions?.height}
      />
    </>
  )
}
