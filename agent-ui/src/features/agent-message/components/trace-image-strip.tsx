import { Info } from "lucide-react"
import { memo, useId, useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { AgentDisclosure } from "@/components/agents/agent-disclosure"
import { MessageResponse } from "@/components/ai-elements/message"
import { Skeleton } from "@/components/ui/skeleton"
import { useActiveSession } from "@/features/chat-session"
import { fileNameFromPath, resolveAgainstCwd } from "@/lib/file-path"
import { focusRing } from "@/lib/surfaces"
import { cn } from "@/lib/utils"
import { fileReadView } from "../file-read-view"
import { imageToolInput, imageToolString } from "../image-tool-data"
import { isImageReadTool } from "../image-tools"
import { isToolRunning } from "../tool-activity"
import { traceFilePath, type TraceTool } from "../trace-groups"
import { ImageToolPreview } from "./image-tool-preview"
import { QuoteSelectable } from "./quote-selectable"

function imagePath(block: TraceTool) {
  return isImageReadTool(block.name) ? imageToolString(imageToolInput(block), "image_path") : traceFilePath(block)
}

// Info selection changes only the buttons and details, never the image sources.
const Thumbnail = memo(function Thumbnail({ block, cwd, name }: { block: TraceTool; cwd: string; name: string }) {
  const { t } = useTranslation()
  const path = imagePath(block)
  const model = isImageReadTool(block.name)
  const view = model ? undefined : fileReadView(block.tool)
  if (block.tool?.ok === false && !(model && path)) {
    return <div role="alert" className="flex h-20 w-32 items-center justify-center rounded-lg bg-muted text-ui text-destructive">{t("agentMessage.toolFailed")}</div>
  }
  if (view?.kind === "image") {
    return <ImageToolPreview variant="strip" src={view.src} alt={name} />
  }
  if (path) return <ImageToolPreview variant="strip" path={resolveAgainstCwd(path, cwd)} alt={name} />
  if (isToolRunning(block.tool)) return <Skeleton className="h-20 w-32" />
  return <div role="alert" className="flex h-20 w-44 items-center rounded-lg bg-muted text-ui text-destructive">{t("agentMessage.imageTools.loadFailed")}</div>
})

function ModelInput({ block }: { block: TraceTool }) {
  const { t } = useTranslation()
  const prompt = imageToolString(imageToolInput(block), "prompt")
  return (
    <QuoteSelectable className="space-y-1 pb-2 text-sm wrap-anywhere text-foreground">
      <p className="text-xs text-muted-foreground">{t("toolCard.input")}</p>
      <p className="text-muted-foreground">{imagePath(block)}</p>
      <p className="whitespace-pre-wrap">{prompt || t("agentMessage.imageTools.inputPending")}</p>
    </QuoteSelectable>
  )
}

function ModelOutput({ block }: { block: TraceTool }) {
  const { t } = useTranslation()
  const running = isToolRunning(block.tool)
  const output = block.tool?.output
  return (
    <QuoteSelectable className="space-y-1 pt-2 text-sm wrap-anywhere text-foreground">
      <p className="text-xs text-muted-foreground">{t("agentMessage.imageTools.modelOutput")}</p>
      {block.tool?.ok === false ? (
        <p role="alert" className="whitespace-pre-wrap text-destructive">{output || t("agentMessage.toolFailed")}</p>
      ) : output ? (
        <MessageResponse mode={running ? "streaming" : "static"} isAnimating={running} className="min-w-0 text-sm wrap-anywhere">
          {output}
        </MessageResponse>
      ) : running ? (
        <Skeleton className="h-5 w-2/3 motion-reduce:animate-none" role="status"><span className="sr-only">{t("agentMessage.toolRunning")}</span></Skeleton>
      ) : (
        <p className="text-muted-foreground">{t("agentMessage.imageTools.emptyOutput")}</p>
      )}
    </QuoteSelectable>
  )
}

function FileDetails({ block }: { block: TraceTool }) {
  const view = fileReadView(block.tool)
  return (
    <div className="space-y-2 pt-1 text-sm wrap-anywhere">
      <p className="text-ui">{imagePath(block)}</p>
      {view?.kind === "text" && <pre className="max-h-56 overflow-auto whitespace-pre-wrap">{view.content}</pre>}
    </div>
  )
}

export function TraceImageStrip({ tools }: { tools: TraceTool[] }) {
  const { runCwd } = useActiveSession()
  return <ImageReadPreviews tools={tools} cwd={runCwd} />
}

export function ImageReadPreviews({ tools, cwd }: { tools: TraceTool[]; cwd: string }) {
  const { t } = useTranslation()
  // Retain the content while the panels close, including when a click reverses the transition.
  const [detail, setDetail] = useState<{ id: string; open: boolean }>()
  const inputId = useId()
  const outputId = useId()
  const active = tools.find((block) => block.id === detail?.id)
  const model = active && isImageReadTool(active.name)
  const open = !!active && !!detail?.open
  const viewport = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const strip = viewport.current!
    const refreshEdges = () => {
      const left = strip.scrollLeft > 1
      const right = strip.scrollWidth - strip.scrollLeft - strip.clientWidth > 1
      strip.style.maskImage = !left && !right ? "" :
        `linear-gradient(to right, ${left ? "transparent, black 1.5rem" : "black"}, ${right ? "black calc(100% - 1.5rem), transparent" : "black"})`
    }
    const observer = new ResizeObserver(refreshEdges)
    observer.observe(strip)
    observer.observe(strip.firstElementChild!)
    strip.addEventListener("scroll", refreshEdges, { passive: true })
    return () => {
      observer.disconnect()
      strip.removeEventListener("scroll", refreshEdges)
    }
  }, [])

  return (
    <div className="min-w-0">
      <AgentDisclosure id={inputId} open={open && !!model} unmountOnClose>
        {model && <ModelInput block={active} />}
      </AgentDisclosure>
      <div ref={viewport} data-trace-images="" data-layout-scroll-anchor className="overflow-x-auto overscroll-x-contain [scrollbar-width:none]">
        <div className="flex w-max gap-2">
          {tools.map((block, index) => {
            const name = fileNameFromPath(imagePath(block)) || t("agentMessage.imageTools.sourceNumber", { number: index + 1 })
            const expanded = open && active.id === block.id
            return (
              <div key={block.id} className="group/thumb relative shrink-0">
                <Thumbnail block={block} cwd={cwd} name={name} />
                <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-background/90 px-1 text-[11px] tabular-nums text-foreground"
                  aria-label={t("richReply.position", { index: index + 1, count: tools.length })}>{index + 1} / {tools.length}</span>
                <button type="button" aria-label={t("agentMessage.trace.imageDetails", { name })}
                  aria-expanded={expanded} aria-controls={expanded ? (model ? `${inputId} ${outputId}` : outputId) : undefined}
                  onClick={() => setDetail({ id: block.id, open: !expanded })}
                  className={cn("absolute top-1 right-1 grid size-6 place-items-center rounded-md bg-background/90 text-foreground shadow-xs transition-opacity duration-150 [@media(hover:hover)]:opacity-0 group-hover/thumb:opacity-100 group-focus-within/thumb:opacity-100 aria-expanded:opacity-100 motion-reduce:transition-none", focusRing)}>
                  <Info className="size-3.5" aria-hidden />
                </button>
              </div>
            )
          })}
        </div>
      </div>
      <AgentDisclosure id={outputId} open={open} unmountOnClose>
        {active && (model ? <ModelOutput key={active.id} block={active} /> : <FileDetails block={active} />)}
      </AgentDisclosure>
    </div>
  )
}
