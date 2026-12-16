import {
  AppWindow, Bot, Braces, Code2, FilePenLine, FilePlusCorner, FileScan, Image, Images,
  PanelsTopLeft, Presentation, SearchCode, Workflow, Wrench,
} from "lucide-react"
import { motion } from "motion/react"
import { createContext, memo, useContext, useState, type ComponentType, type ReactNode } from "react"

import { AnalyzingImage } from "@/components/loading-ui/analyzing-image"
import { CreativityIcon } from "@/features/creativity-3d/creativity-icon"
import { ApplicationControlIcon } from "@/features/desktop-app/application-control-icon"
import { useMotionPreference } from "@/hooks/use-motion-preference"
import { cn } from "@/lib/utils"
import { AgentDashboardIcon } from "./agent-dashboard-icon"
import { BashToolIcon } from "./bash-tool-icon"
import { ComputerUseIcon } from "./computer-use-icon"
import { MotionProjectIcon } from "./motion-project-icon"
import "./tool-icon.css"

type MotionProps = { active: boolean; className: string }
type Glyph = ComponentType<{ className?: string; children?: ReactNode }>

function accent(Icon: Glyph, motionClass: string, detail?: ReactNode) {
  return { animated: function Accent({ active, className }: MotionProps) {
    return <Icon aria-hidden className={cn(className, active && motionClass)}>{active && detail}</Icon>
  } }
}

function swap(animated: Glyph | string, still: Glyph | string = animated) {
  return { animated: function Swap({ active, className }: MotionProps) {
    const Icon = active ? animated : still
    if (typeof Icon !== "string") return <Icon aria-hidden className={className} />
    return active
      ? <span aria-hidden className={className} data-tool-frames={Icon} />
      : <span aria-hidden className={className} data-tool-still={Icon} />
  } }
}

function ScanningFile({ className }: { className?: string }) {
  return <FileScan aria-hidden className={cn(className, "tool-read")}><path d="M8 9h8" /></FileScan>
}

function SearchingFile({ className }: { className?: string }) {
  return (
    <FileScan aria-hidden className={className}>
      <svg x="6.5" y="6.5" width="6" height="10" overflow="hidden">
        <path className="animate-bash-scroll inert:animate-none motion-reduce:animate-none"
          d="M1.25 2h3.5M1.25 7h2M1.25 12h1.5M1.25 17.5h3.5M1.25 23h3M1.25 28h3.5M1.25 33h2" />
      </svg>
    </FileScan>
  )
}

// Adjacent faces share a corner color. The fixed elevation keeps the bottom hidden.
const cubeCorners = ["center", "right", "center", "left"]
function TurningCube({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("tool-cube relative transform-3d", className)}>
      {cubeCorners.map((color, i) => (
        <svg key={i} className="size-2" viewBox="0 0 16 16" style={{ transform: `rotateY(${i * 90}deg) translateZ(var(--spacing))` }}>
          <path stroke={`var(--creativity-${color})`} d="M4 0H0V4 M0 12V16H4" />
          <path stroke={`var(--creativity-${cubeCorners[(i + 1) % 4]})`} d="M12 0H16V4 M16 12V16H12" />
        </svg>
      ))}
      <svg className="size-2" viewBox="0 0 16 16" style={{ transform: "rotateX(90deg) translateZ(var(--spacing))" }}>
        <path stroke="var(--creativity-center)" d="M16 4V0H12 M0 12V16H4" />
        <path stroke="var(--creativity-left)" d="M0 4V0H4" />
        <path stroke="var(--creativity-right)" d="M12 16H16V12" />
      </svg>
    </span>
  )
}

const icons = {
  bash: { animated: BashToolIcon },
  read: swap(ScanningFile, "memory"),
  write: accent(FilePlusCorner, "tool-write", (
    <>
      <g><path d="M8 10h8" /></g>
      <g><path d="M8 14h4" /></g>
    </>
  )),
  edit: accent(FilePenLine, "tool-edit"),
  search: swap(SearchingFile, SearchCode),
  list: swap("list"),
  web: swap("web"),
  skill: swap("skill", "memory"),
  dashboard: accent(AgentDashboardIcon, "tool-dashboard"),
  creativity: swap(TurningCube, CreativityIcon),
  applicationControl: accent(ApplicationControlIcon, "tool-cast"),
  computerUse: accent(ComputerUseIcon, "tool-monitor-dot", <circle cx="19" cy="6" r="3" opacity="0" />),
  openmotion: accent(MotionProjectIcon, "tool-clapper"),
  memory: swap("memory"),
  compact: ({ className }: { className: string }) => <span aria-hidden className={className} data-tool-still="compact" />,
  imageRead: swap(AnalyzingImage, "image"),
  imageGen: swap("generate", Image),
  imageEdit: swap("generate", Images),
  canvas: AppWindow,
  whiteboard: PanelsTopLeft,
  visualize: Presentation,
  codemode: Code2,
  classifier: Braces,
  agent: Bot,
  workflow: Workflow,
  desktop: swap("computer"),
  browser: swap("computer", "browser"),
  mcp: McpMark,
  other: Wrench,
}

function McpMark({ className }: { className: string }) {
  return <span data-slot="mcp-tool-icon" aria-hidden className={cn(className,
    "bg-current mask-[url(@lobehub/icons-static-svg/icons/mcp.svg)] mask-center mask-contain mask-no-repeat")} />
}

const CurrentTool = createContext(false)

export function ToolIconScope({ current, children }: { current: boolean; children: ReactNode }) {
  return <CurrentTool value={current}>{children}</CurrentTool>
}

type ToolIconProps = { kind: keyof typeof icons; current?: boolean; className?: string }

export const ToolIcon = memo(function ToolIcon({ kind, current, className }: ToolIconProps) {
  const inCurrentTool = useContext(CurrentTool)
  const Icon = icons[kind]
  const slot = cn(className, "block shrink-0 size-(--text-ui)")
  if (!("animated" in Icon)) return <Icon aria-hidden className={slot} />
  if (!(current ?? inCurrentTool)) return <Icon.animated active={false} className={slot} />
  return <MotionGlyph icon={Icon.animated} className={slot} />
})

function MotionGlyph({ icon: Icon, className }: { icon: ComponentType<MotionProps>; className: string }) {
  const reduce = useMotionPreference()
  const [visible, setVisible] = useState(false)
  if (reduce) return <Icon active={false} className={className} />

  return (
    <motion.span aria-hidden className={className}
      onViewportEnter={() => setVisible(true)} onViewportLeave={() => setVisible(false)}>
      {visible && <Icon active className="block size-full" />}
    </motion.span>
  )
}
