import {
  ActivityIcon, ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon,
  CircleAlertIcon, FileClockIcon, FileDiffIcon, GitBranchIcon, GitCommitHorizontalIcon,
  LaptopIcon, ListChecksIcon, MoveRightIcon,
} from "lucide-react"
import { AnimatePresence, LayoutGroup, motion, useIsPresent, useReducedMotionConfig } from "motion/react"
import { useContext } from "react"
import { useTranslation } from "react-i18next"

import { DraftBadge } from "@/features/drafts/drafts"
import { useDraftCounts, useDraftRoute } from "@/features/drafts/draft-context"
import { UNSCOPED } from "@/features/drafts/draft-store"
import { AgentPlan } from "@/components/elements/agent-plan"
import { ActionSwapText } from "@/components/motion/action-swap"
import { StableText } from "@/components/motion/stable-text"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Popover, PopoverContent } from "@/components/ui/popover"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipHint } from "@/components/ui/tooltip"
import { useActiveSession } from "@/features/chat-session"
import { DesktopAppContext } from "@/features/desktop-app/context"
import { ComputerPreview, DesktopAppPreview } from "@/features/desktop-app/preview"
import { HarnessBrandLogo } from "@/features/sidebar/header/harness-brand-logo"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { getHarnessOption } from "@/features/sidebar/header/harness-options"
import { useWorkspaceWorkflow } from "@/features/workspace/use-workspace-workflow"
import { useOptionalWorkspaceFiles } from "@/features/workspace/workspace-files-context"
import { EASE_OUT } from "@/lib/ease"
import { fileNameFromPath } from "@/lib/file-path"
import { cn } from "@/lib/utils"

import { AGENT_CHAT_HEADER_HEIGHT } from "../agent-chat-layout"
import { type BackgroundTask, taskIsActive, useBackgroundTasks } from "../background-task-store"
import { useSessionView } from "../session-view-context"
import type { TaskPlan } from "../task-plan"
import type { useProjectGitStatus } from "../use-project-git-status"

type DetailsProps = {
  plan: TaskPlan | null
  git: ReturnType<typeof useProjectGitStatus>
}

const row = "flex min-h-[33px] w-full items-center gap-2.5 px-2 text-left text-[13px] leading-5 font-semibold text-foreground max-md:min-h-11"
const action = cn(row, "h-auto justify-start border-0 py-1")
const icon = "size-[17px] shrink-0 text-muted-foreground"
const secondary = "ml-auto flex items-center gap-1.5 text-xs font-normal text-muted-foreground"
const reveal = "motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-out starting:opacity-0"
const card = "w-[17.5rem] overflow-y-auto overscroll-contain rounded-2xl border border-border/75 bg-popover text-popover-foreground shadow-md scrollbar-thin"
const closed = { opacity: 0, y: -4, scale: 0.97 }
const visible = { opacity: 1, y: 0, scale: 1 }
const enter = { duration: 0.18, ease: EASE_OUT }
const leave = { duration: 0.125, ease: EASE_OUT }

// Announce one complete value while only rolling the numbers that changed.
function Metric({ text, className }: { text: string; className?: string }) {
  const pieces = text.split(/(\d[\d,.]*)/).map((part, index) => ({
    id: String(index), text: part, count: index % 2 === 1, steady: index % 2 === 0,
  })).filter((piece) => piece.text)
  return <StableText pieces={pieces} className={cn(reveal, className)} />
}

function DetailLabel({ text, className }: { text: string; className?: string }) {
  return (
    <ActionSwapText value={text} animation="roll" className={cn("min-w-0 overflow-hidden", reveal, className)}>
      {text}
    </ActionSwapText>
  )
}

export function SessionDetails(props: DetailsProps) {
  const { details } = useSessionView()
  const { t } = useTranslation()
  const reduced = useReducedMotionConfig()
  const instant = reduced || details.instant
  const title = t("agentMessage.details.title")
  const content = <DetailsContent {...props} />
  if (details.mode === "popover") {
    return (
      <Popover handle={details.handle} open={details.open} onOpenChange={(open) => details.setOpen(open)}>
        <PopoverContent align="end" sideOffset={10} aria-label={title}
          className={cn(card, "max-h-(--available-height) max-w-(--available-width) p-0 ring-0")}>
          {content}
        </PopoverContent>
      </Popover>
    )
  }
  if (details.mode === "sheet") {
    return (
      <Sheet open={details.open} onOpenChange={(open) => details.setOpen(open)}>
        <SheetContent side="bottom" className="max-h-[85dvh] gap-0 rounded-t-2xl pb-[env(safe-area-inset-bottom)]">
          <SheetHeader><SheetTitle>{title}</SheetTitle></SheetHeader>
          <div className="overflow-y-auto overscroll-contain">{content}</div>
        </SheetContent>
      </Sheet>
    )
  }
  if (instant && !details.open) return null
  return (
    <LayoutGroup inherit={false}>
      <AnimatePresence>
        {details.open && (
          <motion.aside key="details" aria-label={title} className={cn(card, "absolute right-4 z-30")}
            layout={reduced ? false : "size"} layoutDependency={false}
            style={{
              originX: 0.75, originY: 0,
              top: `calc(${AGENT_CHAT_HEADER_HEIGHT}px + 1rem)`,
              maxHeight: `calc(100% - ${AGENT_CHAT_HEADER_HEIGHT}px - 2rem)`,
            }}
            initial={instant ? false : closed} animate={visible} transition={enter}
            exit={{ ...closed, transition: leave }}>
            {content}
          </motion.aside>
        )}
      </AnimatePresence>
    </LayoutGroup>
  )
}

function DetailsContent({ plan, git }: DetailsProps) {
  const { t } = useTranslation()
  const present = useIsPresent()
  const reduced = useReducedMotionConfig()
  const stream = useContext(DesktopAppContext)
  const { details } = useSessionView()
  const { conversationKey, runCwd, runSessionId } = useActiveSession()
  const { runHarnessId } = useHarness()
  const files = useOptionalWorkspaceFiles()
  const { session } = useDraftRoute()
  const { notes, edits } = useDraftCounts(session)
  const pending = notes + edits
  const showDrafts = session !== UNSCOPED && pending > 0 && !files?.viewingDrafts
  const { openTasks } = useWorkspaceWorkflow()
  const tasks = useBackgroundTasks(`${runHarnessId}:${runSessionId}`).filter(taskIsActive)
  const gitState = git.error ? "error" : !git.summary ? "loading" : git.summary.root ? "repository" : null
  const rowLayout = {
    layout: reduced ? false : "position",
    // Streaming tokens should not trigger layout measurements of unchanged rows.
    layoutDependency: [showDrafts, !!plan, tasks.length > 0, gitState, !!stream?.computer, !!stream?.app].join(":"),
    transition: enter,
  } as const
  const sectionMotion = {
    ...rowLayout,
    initial: reduced ? false : { opacity: 0 },
    animate: { opacity: 1 },
    // Let the existing rows move clear before the inserted text becomes visible.
    transition: { layout: enter, opacity: { delay: 0.045, duration: 0.135, ease: EASE_OUT } },
    exit: reduced ? undefined : { opacity: 0, transition: leave },
  } as const
  const harness = runHarnessId ? t(getHarnessOption(runHarnessId).nameKey) : undefined
  const projectHint = [runCwd, harness].filter(Boolean).join("\n")
  const project = (
    <>
      <LaptopIcon className={icon} />
      <span className="truncate text-sm">{fileNameFromPath(runCwd) || runCwd}</span>
      {runHarnessId && (
        <span role="img" aria-label={harness} className="ml-auto shrink-0">
          <HarnessBrandLogo harnessId={runHarnessId} className="size-[17px]" />
        </span>
      )}
    </>
  )

  function navigate(action: () => void) {
    if (details.mode !== "inline") details.setOpen(false)
    action()
  }

  return (
    <div data-slot="session-details" inert={!present} className="relative divide-y divide-border/80 tabular-nums [&>div]:px-2 [&>div]:py-[7px]">
      <motion.div {...rowLayout}>
        <TooltipHint content={projectHint}>
          {files && runCwd ? (
            <Button variant="ghost" className={action}
              aria-label={t("agentMessage.details.openFiles")} aria-description={projectHint}
              onClick={() => navigate(() => files.openDirectoryInWorkspace(runCwd))}>
              {project}
            </Button>
          ) : <div className={row}>{project}</div>}
        </TooltipHint>
      </motion.div>
      <AnimatePresence key={runCwd} initial={false} mode="popLayout">
        {(plan || tasks.length > 0) && (
          <motion.div key="activity" {...sectionMotion} className="relative">
            <AnimatePresence initial={false} mode="popLayout">
              {plan && <motion.div key="plan" {...sectionMotion}><PlanRow key={conversationKey} plan={plan} /></motion.div>}
              {tasks.length > 0 && (
                <motion.div key="tasks" {...sectionMotion}>
                  <BackgroundTasksRow tasks={tasks} onOpen={() => navigate(openTasks)} />
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
        {showDrafts && files && (
          <motion.div key="drafts" {...sectionMotion}>
            <Button variant="ghost" className={cn(action, "min-h-12")} onClick={() => navigate(files.resumeDrafts)}>
              <FileClockIcon className={icon} />
              <span className="flex min-w-0 flex-col items-start">
                {t("drafts.continue")}
                <span className="text-xs font-normal text-muted-foreground">{t("drafts.summary", { notes, edits })}</span>
              </span>
              <DraftBadge scope={session} count={pending} className="ml-auto" />
              <ChevronRightIcon className="size-3.5 text-muted-foreground" />
            </Button>
          </motion.div>
        )}
        {runCwd && gitState && (
          <motion.div key="git" {...sectionMotion}>
            <GitRows git={git} onOpen={(root) => navigate(() => files?.openDirectoryInWorkspace(runCwd, root))} />
          </motion.div>
        )}
        {stream?.computer && <motion.div key="computer" {...sectionMotion}><ComputerPreview onNavigate={navigate} /></motion.div>}
        {stream?.app && <motion.div key="preview" {...sectionMotion}><DesktopAppPreview onNavigate={navigate} /></motion.div>}
      </AnimatePresence>
    </div>
  )
}

function BackgroundTasksRow({ tasks, onOpen }: { tasks: BackgroundTask[]; onOpen: () => void }) {
  const { t } = useTranslation()
  const taskCounts = (["running", "pending", "paused"] as const).flatMap((state) => {
    const count = tasks.filter((task) => task.status === state).length
    return count ? [{ state, label: t(`agentMessage.details.${state}`, { count }) }] : []
  })

  return (
    <Button variant="ghost" className={cn(action, "gap-1.5")} onClick={onOpen}>
      <ActivityIcon className={icon} />
      <span className="ml-1 flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-1.5">
        {t("agentMessage.details.tasks")}
        <span className={cn(secondary, "ml-0 flex-wrap gap-y-0")}>
          <span className={cn("size-1.5 rounded-full", taskCounts[0]?.state === "running" ? "bg-status-running" : "bg-muted-foreground")} />
          {taskCounts.map(({ state, label }) => <Metric key={state} text={label} />)}
        </span>
      </span>
      <ChevronRightIcon className="size-3.5 text-muted-foreground" />
    </Button>
  )
}

function PlanRow({ plan }: { plan: TaskPlan }) {
  const { t } = useTranslation()
  const title = plan.steps[plan.activeIndex] ?? t("agentMessage.details.done")
  return (
    <Collapsible>
      <CollapsibleTrigger render={<Button variant="ghost" className={cn(action, "group/plan")} />}>
        <ListChecksIcon className={icon} />
        <DetailLabel text={title} />
        <span className={secondary}>
          <Metric text={`${plan.completedCount}/${plan.tasks.length}`} />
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
  if (!summary) return (
    <div role="status" aria-label={t("common.loading")}>
      <div className={row}><Skeleton className="h-3 w-1/2" /></div>
      <div className={row}><Skeleton className="h-3 w-3/4" /></div>
    </div>
  )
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
          <DetailLabel text={branch ?? commit?.slice(0, 7) ?? ""} />
          {upstream && <span className={cn(secondary, "-ml-1 min-w-0")}>
            <MoveRightIcon className="size-3.5 shrink-0" /><DetailLabel text={upstream} />
          </span>}
          {(ahead > 0 || behind > 0) && <span className={cn(secondary, "shrink-0 gap-1")}>
            {ahead > 0 && <span className="flex items-center" aria-label={t("agentMessage.details.ahead", { count: ahead })}>
              <ArrowUpIcon className="size-3.5" /><Metric text={format(ahead)} />
            </span>}
            {behind > 0 && <span className="flex items-center" aria-label={t("agentMessage.details.behind", { count: behind })}>
              <ArrowDownIcon className="size-3.5" /><Metric text={format(behind)} />
            </span>}
          </span>}
        </div>
      </TooltipHint>
      <TooltipHint content={hint}>
        <Button variant="ghost" className={cn(action, "gap-1")} onClick={() => onOpen(root)} aria-label={`${label}\n${hint}`}>
          <FileDiffIcon className={cn(icon, "mr-1.5", conflicts > 0 && "text-status-error")} />
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-1">
            <DetailLabel text={label} />
            {files > 0 && <span className={cn(secondary, "ml-0 flex-wrap gap-x-1 gap-y-0 text-xs")}>
              <Metric text={fileCount} />
              {additions !== null && <Metric className="font-medium text-status-success brightness-75 dark:brightness-100" text={`+${format(additions)}`} />}
              {deletions !== null && <Metric className="font-medium text-status-error brightness-75 dark:brightness-100" text={`−${format(deletions)}`} />}
              {partial && <span aria-label={t("agentMessage.details.partial")}>*</span>}
            </span>}
          </span>
          <ChevronRightIcon className="size-3.5 text-muted-foreground" />
        </Button>
      </TooltipHint>
    </div>
  )
}
