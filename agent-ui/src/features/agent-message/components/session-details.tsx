import {
  ActivityIcon, ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon,
  CircleAlertIcon, FileDiffIcon, FolderOpenIcon, GitBranchIcon, GitCommitHorizontalIcon,
  LaptopIcon, ListChecksIcon, MoveRightIcon,
} from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { useTranslation } from "react-i18next"

import { AgentPlan } from "@/components/elements/agent-plan"
import { TextCascade } from "@/components/motion/text-cascade"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Popover, PopoverContent } from "@/components/ui/popover"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipHint } from "@/components/ui/tooltip"
import { useActiveSession } from "@/features/chat-session"
import { displayModelName } from "@/features/model-settings/model-provider"
import { HarnessBrandLogo } from "@/features/sidebar/header/harness-brand-logo"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { getHarnessOption } from "@/features/sidebar/header/harness-options"
import { useWorkspaceWorkflow } from "@/features/workspace/use-workspace-workflow"
import { useOptionalWorkspaceFiles } from "@/features/workspace/workspace-files-context"
import { fileNameFromPath } from "@/lib/file-path"
import { cn } from "@/lib/utils"

import { AGENT_CHAT_HEADER_HEIGHT } from "../agent-chat-layout"
import { taskIsActive, useBackgroundTasks } from "../background-task-store"
import { parseModelReference } from "../composer-model-selection"
import { useSessionView } from "../session-view-context"
import type { TaskPlan } from "../task-plan"
import type { useProjectGitStatus } from "../use-project-git-status"

type DetailsProps = {
  modelReference: string | null
  plan: TaskPlan | null
  git: ReturnType<typeof useProjectGitStatus>
}

const row = "flex min-h-[33px] w-full items-center gap-2.5 px-2 text-left text-[13px] leading-5 font-medium text-foreground/90 max-md:min-h-11"
const action = cn(row, "h-auto justify-start border-0 py-1")
const icon = "size-[17px] shrink-0 text-muted-foreground"
const secondary = "ml-auto flex items-center gap-1.5 text-[12.5px] font-normal text-muted-foreground"
const card = "w-[17.5rem] overflow-y-auto overscroll-contain rounded-2xl border bg-popover text-popover-foreground shadow-xs scrollbar-thin"

export function SessionDetails(props: DetailsProps) {
  const { details } = useSessionView()
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  const title = t("agentMessage.details.title")
  const content = <DetailsContent {...props} />
  if (details.mode === "popover") {
    return (
      <Popover handle={details.handle} open={details.open} onOpenChange={details.setOpen}>
        <PopoverContent align="end" sideOffset={10} aria-label={title}
          className={cn(card, "max-h-(--available-height) max-w-(--available-width) p-0 ring-0")}>
          {content}
        </PopoverContent>
      </Popover>
    )
  }
  if (details.mode === "sheet") {
    return (
      <Sheet open={details.open} onOpenChange={details.setOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] gap-0 rounded-t-2xl pb-[env(safe-area-inset-bottom)]">
          <SheetHeader><SheetTitle>{title}</SheetTitle></SheetHeader>
          <div className="overflow-y-auto overscroll-contain">{content}</div>
        </SheetContent>
      </Sheet>
    )
  }
  if (!details.open) return null
  return (
    <motion.aside aria-label={title} className={cn(card, "absolute right-4 z-30")}
      style={{ top: `calc(${AGENT_CHAT_HEADER_HEIGHT}px + 1rem)`, maxHeight: `calc(100% - ${AGENT_CHAT_HEADER_HEIGHT}px - 2rem)` }}
      initial={reducedMotion ? false : { opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }} transition={{ duration: reducedMotion ? 0 : 0.15 }}>
      {content}
    </motion.aside>
  )
}

function DetailsContent({ modelReference, plan, git }: DetailsProps) {
  const { t } = useTranslation()
  const { details } = useSessionView()
  const { runCwd, runSessionId } = useActiveSession()
  const { runHarnessId } = useHarness()
  const files = useOptionalWorkspaceFiles()
  const { openTasks } = useWorkspaceWorkflow()
  const tasks = useBackgroundTasks(`${runHarnessId}:${runSessionId}`).filter(taskIsActive)
  const model = parseModelReference(modelReference)?.modelId
  const harness = runHarnessId && t(getHarnessOption(runHarnessId).nameKey)
  const taskCounts = (["running", "pending", "paused"] as const).flatMap((state) => {
    const count = tasks.filter((task) => task.status === state).length
    return count ? [{ state, label: t(`agentMessage.details.${state}`, { count }) }] : []
  })

  function navigate(action: () => void) {
    if (details.mode !== "inline") details.setOpen(false)
    action()
  }

  return (
    <div data-slot="session-details" className="divide-y divide-border/80 tabular-nums [&>div]:px-2 [&>div]:py-[7px]">
      <div>
        <TooltipHint content={runCwd}>
          <div className={row}>
            <LaptopIcon className={icon} />
            <span className="truncate font-semibold">{fileNameFromPath(runCwd) || runCwd}</span>
            {files && runCwd && (
              <Button variant="ghost" size="icon-sm" className="-mr-2 ml-auto h-7 text-muted-foreground max-md:size-10"
                aria-label={t("agentMessage.details.openFiles")}
                onClick={() => navigate(() => files.openDirectoryInWorkspace(runCwd))}>
                <FolderOpenIcon />
              </Button>
            )}
          </div>
        </TooltipHint>
        {runHarnessId && <TooltipHint content={model ? `${harness}\n${model}` : harness}>
          <div className={row}>
            <HarnessBrandLogo harnessId={runHarnessId} className="size-[17px] shrink-0" />
            <span className="shrink-0">{harness}</span>
            {model && <span className={cn(secondary, "block truncate")}>{displayModelName(model)}</span>}
          </div>
        </TooltipHint>}
      </div>
      {(plan || tasks.length > 0) && (
        <div>
          {plan && <PlanRow plan={plan} />}
          {tasks.length > 0 && (
            <Button variant="ghost" className={cn(action, "gap-1.5")} onClick={() => navigate(openTasks)}>
              <ActivityIcon className={icon} />
              <span className="ml-1 flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-1.5">
                {t("agentMessage.details.tasks")}
                <span className={cn(secondary, "ml-0 flex-wrap gap-y-0")}>
                  <span className={cn("size-1.5 rounded-full", taskCounts[0]?.state === "running" ? "bg-status-running" : "bg-muted-foreground")} />
                  {taskCounts.map(({ state, label }) => <TextCascade key={state} text={label} />)}
                </span>
              </span>
              <ChevronRightIcon className="size-3.5 text-muted-foreground" />
            </Button>
          )}
        </div>
      )}
      {runCwd && <GitRows git={git} onOpen={(root) => navigate(() => files?.openDirectoryInWorkspace(runCwd, root))} />}
    </div>
  )
}

function PlanRow({ plan }: { plan: TaskPlan }) {
  const { t } = useTranslation()
  const title = plan.steps[plan.activeIndex] ?? t("agentMessage.details.done")
  return (
    <Collapsible>
      <CollapsibleTrigger render={<Button variant="ghost" className={cn(action, "group/plan")} />}>
        <ListChecksIcon className={icon} />
        <span className="truncate">{title}</span>
        <span className={secondary}>
          <TextCascade text={`${plan.completedCount}/${plan.tasks.length}`} />
          <ChevronDownIcon className="size-3.5 transition-transform group-aria-expanded/plan:rotate-180 motion-reduce:transition-none" />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-150 data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <AgentPlan hideHeader steps={plan.steps} activeIndex={plan.activeIndex} className="p-2" />
      </CollapsibleContent>
    </Collapsible>
  )
}

function GitRows({ git, onOpen }: { git: DetailsProps["git"]; onOpen: (root: string) => void }) {
  const { t, i18n } = useTranslation()
  const { summary, error, retry } = git
  if (error) return (
    <div>
      <TooltipHint content={error}>
        <Button variant="ghost" className={action} onClick={retry}>
          <CircleAlertIcon className={icon} />{t("agentMessage.git.retry")}
        </Button>
      </TooltipHint>
    </div>
  )
  if (!summary) return <div role="status" aria-label={t("common.loading")}><Skeleton className="m-2 h-4 w-1/2" /></div>
  const { root, branch, commit, upstream, ahead, behind, files, conflicts, additions, deletions, partial } = summary
  if (!root) return null
  const BranchIcon = branch ? GitBranchIcon : GitCommitHorizontalIcon
  const format = (n: number) => n.toLocaleString(i18n.language, n >= 10000 ? { notation: "compact" } : undefined)
  const label = conflicts ? t("agentMessage.details.conflicts", { count: conflicts })
    : t(files ? "agentMessage.details.changes" : "agentMessage.details.clean")
  const fileCount = t("agentMessage.details.files", { count: files })
  const hint = [
    root,
    files && fileCount,
    additions !== null && deletions !== null && t("agentMessage.details.lines", {
      base: commit ? "HEAD" : t("agentMessage.details.emptyTree"), additions, deletions,
    }),
    files && additions === null && !partial && t("agentMessage.details.noText"),
    partial && t("agentMessage.details.partial"),
  ].filter(Boolean).join("\n")
  return (
    <div>
      <TooltipHint content={[branch ?? commit, upstream].filter(Boolean).join(" → ")}>
        <div className={row}>
          <BranchIcon className={icon} />
          <span className="truncate">{branch ?? commit?.slice(0, 7)}</span>
          {upstream && <span className={cn(secondary, "-ml-1 min-w-0")}>
            <MoveRightIcon className="size-3.5 shrink-0" /><span className="truncate">{upstream}</span>
          </span>}
          {(ahead > 0 || behind > 0) && <span className={cn(secondary, "shrink-0 gap-1")}>
            {ahead > 0 && <span className="flex items-center" aria-label={t("agentMessage.details.ahead", { count: ahead })}>
              <ArrowUpIcon className="size-3.5" /><TextCascade text={format(ahead)} />
            </span>}
            {behind > 0 && <span className="flex items-center" aria-label={t("agentMessage.details.behind", { count: behind })}>
              <ArrowDownIcon className="size-3.5" /><TextCascade text={format(behind)} />
            </span>}
          </span>}
        </div>
      </TooltipHint>
      <TooltipHint content={hint}>
        <Button variant="ghost" className={cn(action, "gap-1")} onClick={() => onOpen(root)} aria-label={`${label}\n${hint}`}>
          <FileDiffIcon className={cn(icon, "mr-1.5", conflicts > 0 && "text-status-error")} />
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-1">
            {label}
            {files > 0 && <span className={cn(secondary, "ml-0 flex-wrap gap-x-1 gap-y-0 text-xs")}>
              <TextCascade text={fileCount} />
              {additions !== null && <TextCascade className="font-medium text-status-success brightness-75 dark:brightness-100" text={`+${format(additions)}`} />}
              {deletions !== null && <TextCascade className="font-medium text-status-error brightness-75 dark:brightness-100" text={`−${format(deletions)}`} />}
              {partial && <span aria-label={t("agentMessage.details.partial")}>*</span>}
            </span>}
          </span>
          <ChevronRightIcon className="size-3.5 text-muted-foreground" />
        </Button>
      </TooltipHint>
    </div>
  )
}
