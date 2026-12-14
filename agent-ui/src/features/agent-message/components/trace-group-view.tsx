import { memo, useId, useState, type ReactNode } from "react"
import { ChevronDown, Images, Layers } from "lucide-react"
import { motion } from "motion/react"
import { useTranslation } from "react-i18next"

import { AgentDisclosure } from "@/components/agents/agent-disclosure"
import { useMotionPreference } from "@/hooks/use-motion-preference"
import { EASE_OUT, SPRING_SWAP } from "@/lib/ease"
import { fileNameFromPath } from "@/lib/file-path"
import { focusRing } from "@/lib/surfaces"
import { cn } from "@/lib/utils"
import { imageToolInput, imageToolString } from "../image-tool-data"
import { externalMcpToolName, mcpToolTitle } from "../mcp-tool-data"
import { isBashTool, isToolRunning, toolItemStatusLabel } from "../tool-activity"
import { toolIconKind } from "../tool-icon-kind"
import { traceFilePath, type TraceGroup, type TraceTool } from "../trace-groups"
import { ToolIcon } from "./tool-icon"
import { TraceImageStrip } from "./trace-image-strip"

type Props = {
  group: TraceGroup
  live: boolean
  atEnd: boolean
  renderTool: (block: TraceTool, current: boolean, onOpenChange?: (open: boolean) => void) => ReactNode
}

export function TraceGroupView({ group, live, atEnd, renderTool }: Props) {
  const { t } = useTranslation()
  const panelId = useId()
  const images = group.kind === "images"
  const tools = group.tools
  const multiple = tools.length > 1
  // Keep the singleton mounted when a second call arrives while its detail is open.
  const [detailOpen, setDetailOpen] = useState(false)
  const [expanded, setExpanded] = useState<boolean>()
  const open = !multiple || (expanded ?? (images || detailOpen))
  let running = false
  let failed = 0
  for (const block of tools) {
    if (live && isToolRunning(block.tool)) running = true
    if (block.tool?.ok === false) failed++
  }
  const label = images
    ? t(running ? "agentMessage.trace.imagesRunning" : "agentMessage.trace.imagesDone", { count: tools.length })
    : t(running ? "agentMessage.trace.toolsRunning" : "agentMessage.trace.toolsDone", { count: tools.length })
  const failures = failed ? t("agentMessage.trace.failures", { count: failed }) : ""
  const swap = !images && !open && live && (running || atEnd)
  const current = live && atEnd
  const Icon = images ? Images : Layers

  if (images && !multiple) return renderTool(tools[0], current)

  return (
    <div className="min-w-0" data-trace-group={multiple ? group.kind : undefined}>
      {multiple && (
        <button type="button" aria-expanded={open} aria-controls={panelId}
          onClick={() => setExpanded(!open)}
          className={cn("flex w-fit max-w-full min-w-0 items-end gap-1 rounded-md py-0.5 text-left text-ui leading-5 text-muted-foreground/70 hover:text-muted-foreground", focusRing)}>
          {swap ? (
            <ToolWheel tools={tools} atEnd={atEnd} />
          ) : (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Icon aria-hidden className="size-(--text-ui) shrink-0" />
              <span className="truncate">{label}</span>
            </span>
          )}
          {failures && <span className="shrink-0 text-destructive">{failures}</span>}
          <ChevronDown aria-hidden className={cn("mb-0.5 size-4 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none", open && "rotate-180")} />
        </button>
      )}
      <AgentDisclosure open={open} id={panelId} overflowWhenOpen>
        {(open || expanded !== undefined) && <div className={cn("min-w-0", multiple && "mt-1 ml-1.5 flex flex-col gap-1 border-l border-border pl-3")}>
          {images ? <TraceImageStrip tools={tools} /> : tools.map((block) => (
            <div key={block.id} data-layout-scroll-anchor className="min-w-0">
              {renderTool(block, current && open && block === tools.at(-1), multiple ? undefined : setDetailOpen)}
            </div>
          ))}
        </div>}
      </AgentDisclosure>
    </div>
  )
}

function wheelArc(angle: number, height: number, opacity: number) {
  return {
    transform: `translateZ(-1lh) rotateX(${angle}deg) translateZ(1lh) rotateX(${-angle}deg) scaleY(${height})`,
    opacity,
  }
}

const wheelFront = wheelArc(0, 1, 1)
const wheelTop = wheelArc(60, 0.6, 0.75)
const wheelBottom = wheelArc(-90, 0.2, 0)
const wheelExit = { ...wheelArc(90, 0.2, 0), transition: { duration: 0.1, ease: EASE_OUT } }

function ToolWheel({ tools, atEnd }: { tools: TraceTool[]; atEnd: boolean }) {
  const reduce = useMotionPreference()
  const current = tools[tools.length - 1]
  const previous = tools[tools.length - 2]
  // Keep the keyed top row for its last 100ms. A faster swap replaces that slot.
  const [trail, setTrail] = useState<{ top: string; leaving?: TraceTool }>({ top: previous.id })
  if (trail.top !== previous.id) {
    const leaving = reduce ? undefined : tools.find(block => block.id === trail.top && block !== current)
    setTrail({ top: previous.id, leaving })
  } else if (trail.leaving && (reduce || trail.leaving.id === current.id)) {
    setTrail({ top: previous.id })
  }
  const rows = trail.leaving ? [trail.leaving, previous, current] : [previous, current]
  return (
    <span data-trace-wheel="" className="grid min-w-0 grid-cols-[minmax(0,1fr)] overflow-hidden pt-2 perspective-dramatic [mask-image:linear-gradient(to_bottom,transparent,black_0.5rem)]">
      {rows.map((block) => {
        const past = block !== current
        const leaving = block === trail.leaving
        return (
          <motion.span key={block.id} aria-hidden={past}
            className="col-start-1 row-start-1 flex h-5 min-w-0 items-center gap-1.5"
            initial={reduce ? false : past ? wheelFront : wheelBottom}
            animate={leaving ? wheelExit : past ? wheelTop : wheelFront}
            onAnimationComplete={leaving ? () => setTrail(state =>
              state.leaving === block ? { top: state.top } : state) : undefined}
            transition={reduce ? { duration: 0 } : SPRING_SWAP}>
            <ToolHeading block={block} current={!past && atEnd} shimmer={!past && !reduce} />
          </motion.span>
        )
      })}
    </span>
  )
}

const ToolHeading = memo(function ToolHeading({ block, current, shimmer }: { block: TraceTool; current: boolean; shimmer: boolean }) {
  const { t } = useTranslation()
  const { name } = block
  const running = isToolRunning(block.tool)
  const mcp = externalMcpToolName(name)
  const input = imageToolInput(block)
  const command = imageToolString(input, "command")
  const kind = toolIconKind(mcp ?? name, command)
  const detail = isBashTool(name) ? imageToolString(input, "description") || command
    : fileNameFromPath(traceFilePath(block))
  const title = mcp ? mcpToolTitle(block, mcp) : [toolItemStatusLabel(name, running, t), detail].filter(Boolean).join(" ")
  return (
    <>
      <ToolIcon kind={kind} current={current} />
      {shimmer && running ? <RunningTitle title={title} /> : <span className="truncate">{title}</span>}
    </>
  )
})

function RunningTitle({ title }: { title: string }) {
  const [visible, setVisible] = useState(false)
  return (
    <motion.span className={cn("truncate", visible && "shimmer")}
      onViewportEnter={() => setVisible(true)} onViewportLeave={() => setVisible(false)}>
      {title}
    </motion.span>
  )
}
