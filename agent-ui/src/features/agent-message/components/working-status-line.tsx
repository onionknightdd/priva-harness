import { memo, useEffect, useState } from "react"
import { useReducedMotionConfig } from "motion/react"
import { useTranslation } from "react-i18next"
import { MessageCircleQuestionIcon, ShieldQuestionIcon } from "lucide-react"

import { LiveTextScope, StableText, StatusLineShimmer } from "@/components/motion/stable-text"
import { LoadingState } from "@/components/ui/loading-state"

import type { AgentThreadMessage } from "../agent-message-data"
import { currentActivity } from "../current-activity"
import { useProcessElapsedLabel } from "../process-elapsed"

const TurnClock = memo(function TurnClock({ id, createdAt }: Pick<AgentThreadMessage, "id" | "createdAt">) {
  const { t } = useTranslation()
  const clock = useProcessElapsedLabel({ id, createdAt, status: "streaming" }, true, t, true)
  return <span className="shrink-0 text-xs font-normal whitespace-pre tabular-nums"> · {clock}</span>
})

function RunningAction({ text, immediate }: { text: string; immediate: boolean }) {
  const [visible, setVisible] = useState(text)
  const reduced = useReducedMotionConfig()
  // Skip brief gaps between consecutive tools without restarting the sweep.
  useEffect(() => {
    if (text === visible || immediate || reduced) return
    const timer = window.setTimeout(() => setVisible(text), 120)
    return () => window.clearTimeout(timer)
  }, [text, immediate, reduced, visible])
  return (
    <LiveTextScope>
      <StableText pieces={[{ id: "action", text: immediate || reduced ? text : visible }]} className="truncate" />
    </LiveTextScope>
  )
}

export const WorkingStatusLine = memo(function WorkingStatusLine({
  message, waiting,
}: {
  message: AgentThreadMessage
  waiting?: "question" | "tool"
}) {
  const { t } = useTranslation()
  const activity = currentActivity(message)
  const Icon = waiting === "question" ? MessageCircleQuestionIcon : ShieldQuestionIcon
  return (
    <div data-slot="working-status-line" className="flex w-full min-w-0 items-center gap-2.5 py-0.5 text-ui leading-5 font-medium text-muted-foreground">
      {waiting && !message.stopping ? (
        <>
          <Icon aria-hidden className="size-4 shrink-0 text-status-warning" />
          <span role="status">{t(`agentMessage.activity.${waiting}`)}</span>
        </>
      ) : (
        <>
          <LoadingState />
          <StatusLineShimmer active className="inline-block min-w-0 max-w-full">
            <span className="flex min-w-0 items-baseline whitespace-nowrap">
              <RunningAction
                text={t(`agentMessage.activity.${activity.action}`, { count: activity.count })}
                immediate={Boolean(message.stopping)}
              />
              <TurnClock id={message.id} createdAt={message.createdAt} />
            </span>
          </StatusLineShimmer>
        </>
      )}
    </div>
  )
})
