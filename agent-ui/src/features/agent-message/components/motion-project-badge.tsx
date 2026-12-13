import { XIcon } from "lucide-react"
import { motion, useReducedMotionConfig } from "motion/react"
import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { TooltipHint } from "@/components/ui/tooltip"
import { elementTime, type Reference } from "@/features/workspace/motion/api"
import { SPRING_SWAP } from "@/lib/ease"
import { ghostButton } from "@/lib/surfaces"
import { cn } from "@/lib/utils"
import { MotionProjectIcon } from "./motion-project-icon"

export function MotionProjectBadge({ project, onRemove }: { project: Reference; onRemove?: () => void }) {
  const { t } = useTranslation()
  const reduceMotion = useReducedMotionConfig()
  const { element } = project
  const time = element && elementTime(element.seconds)
  const label = element ? t("workspace.motion.elementLabel", { name: element.label, time, project: project.title })
    : t("workspace.motion.referenceLabel", { name: project.title })
  return (
    <TooltipHint content={
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        <span className="block opacity-75">{element?.target.path ?? project.directory}</span>
      </span>
    }>
      <Badge
        data-motion-project-reference=""
        data-motion-element-reference={element ? "" : undefined}
        role="group"
        aria-label={label}
        tabIndex={onRemove ? undefined : 0}
        variant="outline"
        className={cn(
          "mx-0.5 gap-1.5 rounded-lg py-0 pr-2.5 pl-1.5 align-[-0.25rem] text-sm leading-5 indent-0",
          "border-foreground/10 bg-card bg-linear-to-b from-card to-muted/60 shadow-xs hover:border-foreground/20 motion-reduce:transition-none dark:from-popover dark:to-muted",
          // A percentage in max-width makes the inline editor node measure the full title.
          onRemove ? "h-7 w-[calc(100%-0.25rem)] max-w-64 pr-0.5" : "h-6 max-w-[min(16rem,calc(100%-0.25rem))]"
        )}
        render={<motion.span
          initial={onRemove && !reduceMotion ? { opacity: 0, scale: 0.98 } : false}
          animate={{ opacity: 1, scale: 1 }}
          transition={SPRING_SWAP}
        />}
      >
        <span className="pointer-events-none size-5 shrink-0"><MotionProjectIcon /></span>
        <span className="min-w-0 truncate">{element?.label ?? project.title}</span>
        {time && <span className="shrink-0 border-l border-foreground/15 pl-1.5 text-xs text-muted-foreground tabular-nums">{time}</span>}
        {onRemove && (
          <button
            type="button"
            className={cn(ghostButton, "-ml-0.5 size-6 shrink-0 cursor-pointer text-foreground/55 motion-reduce:active:scale-100")}
            aria-label={element ? t("workspace.motion.removeElement", { name: element.label, time }) : t("workspace.motion.removeReference", { name: project.title })}
            onMouseDown={event => event.preventDefault()}
            onClick={event => { event.stopPropagation(); onRemove() }}
          >
            <XIcon aria-hidden="true" className="size-3.5" strokeWidth={2.25} />
          </button>
        )}
      </Badge>
    </TooltipHint>
  )
}
