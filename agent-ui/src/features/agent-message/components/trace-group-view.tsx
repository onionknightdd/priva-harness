import { useId, useState, type ReactNode } from "react"
import { ChevronDown, FilePenLine, FilePlusCorner, FileScan, Images, Layers, Wrench } from "lucide-react"
import { motion, useReducedMotionConfig } from "motion/react"
import { QiRectangleTerminalAi } from "qingicon-react"
import { useTranslation } from "react-i18next"

import { AgentDisclosure } from "@/components/agents/agent-disclosure"
import { EASE_OUT } from "@/lib/ease"
import { fileNameFromPath } from "@/lib/file-path"
import { focusRing } from "@/lib/surfaces"
import { cn } from "@/lib/utils"
import { imageToolInput, imageToolString } from "../image-tool-data"
import { externalMcpToolName, mcpToolTitle } from "../mcp-tool-data"
import { isBashTool, isEditTool, isReadTool, isToolRunning, isWriteTool, toolItemStatusLabel } from "../tool-activity"
import { traceFilePath, type TraceGroup, type TraceTool } from "../trace-groups"
import { McpToolIcon } from "./mcp-tool-item"
import { TraceImageStrip } from "./trace-image-strip"

type Props = {
  group: TraceGroup
  live: boolean
  renderTool: (block: TraceTool, onOpenChange?: (open: boolean) => void) => ReactNode
}

export function TraceGroupView({ group, live, renderTool }: Props) {
  const { t } = useTranslation()
  const panelId = useId()
  const images = group.kind === "images"
  const tools = group.tools
  const multiple = tools.length > 1
  // Keep the singleton mounted when a second call arrives while its detail is open.
  const [detailOpen, setDetailOpen] = useState(false)
  const [expanded, setExpanded] = useState<boolean>()
  const open = !multiple || (expanded ?? (images || detailOpen))
  let active = -1
  let failed = 0
  tools.forEach((block, index) => {
    if (live && isToolRunning(block.tool)) active = index
    if (block.tool?.ok === false) failed++
  })
  const label = images
    ? t(active >= 0 ? "agentMessage.trace.imagesRunning" : "agentMessage.trace.imagesDone", { count: tools.length })
    : t(active >= 0 ? "agentMessage.trace.toolsRunning" : "agentMessage.trace.toolsDone", { count: tools.length })
  const failures = failed ? t("agentMessage.trace.failures", { count: failed }) : ""
  const swap = !images && !open && active >= 0
  const Icon = images ? Images : Layers

  if (images && !multiple) return renderTool(tools[0])

  return (
    <div className="min-w-0" data-trace-group={multiple ? group.kind : undefined}>
      {multiple && (
        <button type="button" aria-expanded={open} aria-controls={panelId}
          onClick={() => setExpanded(!open)}
          className={cn("flex w-fit max-w-full min-w-0 items-end gap-1 rounded-md py-0.5 text-left text-ui leading-5 text-muted-foreground/70 hover:text-muted-foreground", focusRing)}>
          {swap ? (
            <ToolWheel current={tools[active]} previous={active === tools.length - 1 ? tools[active - 1] : tools[tools.length - 1]} />
          ) : (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Icon aria-hidden className="size-[1em] shrink-0" />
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
              {renderTool(block, multiple ? undefined : setDetailOpen)}
            </div>
          ))}
        </div>}
      </AgentDisclosure>
    </div>
  )
}

// beUI Reasoning Text / Swap, driven by call identity instead of an interval.
// Both rows share a grid cell. The mask only exposes the bottom third of the old row.
function ToolWheel({ current, previous }: { current: TraceTool; previous: TraceTool }) {
  const reduce = useReducedMotionConfig()
  return (
    <span data-trace-wheel="" className="grid min-w-0 grid-cols-[minmax(0,1fr)] overflow-hidden pt-2 [mask-image:linear-gradient(to_bottom,transparent,black_0.5rem)]">
      {[previous, current].map((block) => {
        const past = block !== current
        return (
          <motion.span key={block.id} aria-hidden={past}
            className={cn("col-start-1 row-start-1 flex h-5 min-w-0 items-center gap-1.5", past && "pt-1")}
            initial={reduce ? false : past
              ? { opacity: 1, transform: "translateY(0%)" }
              : { opacity: 0, transform: "translateY(15%)" }}
            animate={{ opacity: past ? 0.65 : 1, transform: past ? "translateY(-100%)" : "translateY(0%)" }}
            transition={{ duration: reduce ? 0 : 0.2, ease: EASE_OUT }}>
            <ToolHeading block={block} />
          </motion.span>
        )
      })}
    </span>
  )
}

function ToolHeading({ block }: { block: TraceTool }) {
  const { t } = useTranslation()
  const { name } = block
  const running = isToolRunning(block.tool)
  const mcp = externalMcpToolName(name)
  const Icon = isReadTool(name) ? FileScan : isWriteTool(name) ? FilePlusCorner : isEditTool(name) ? FilePenLine : Wrench
  const bash = isBashTool(name)
  const input = imageToolInput(block)
  const detail = bash ? imageToolString(input, "description") || imageToolString(input, "command")
    : fileNameFromPath(traceFilePath(block))
  const title = mcp ? mcpToolTitle(block, mcp) : [toolItemStatusLabel(name, running, t), detail].filter(Boolean).join(" ")
  return (
    <>
      <span className="inline-flex shrink-0 items-center">
        {mcp ? <McpToolIcon name={mcp} /> : bash ? <QiRectangleTerminalAi aria-hidden size="1.25em" /> : <Icon aria-hidden className="size-[1em]" />}
      </span>
      <span className={cn("truncate", running && "shimmer motion-reduce:animate-none")}>{title}</span>
    </>
  )
}
