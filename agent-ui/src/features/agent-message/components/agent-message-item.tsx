import * as React from "react"
import {
  CheckIcon,
  CopyIcon,
  SplitIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { useTranslation } from "react-i18next"

import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
} from "@/components/ai-elements/message"
import { Button } from "@/components/ui/button"
import { Marker, MarkerContent } from "@/components/ui/marker"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { writeClipboardText } from "@/lib/clipboard"
import { EASE_OUT } from "@/lib/ease"

import { formatSessionRelativeTime, useSharedNow } from "@/lib/relative-time"

import {
  answerTextBlock,
  type AgentThreadMessage,
} from "../agent-message-data"
import { PopupsArmedContext } from "@/components/ui/popups-armed-context"
import { useForkAvailability } from "../fork-context"
import { userMessageSurface } from "../slash-command-envelope"
import { EffortChangeCard, ModelChangeCard } from "./session-setting-change-card"
import { AssistantProcess } from "./assistant-process"
import { assistantTimeline } from "../assistant-timeline"
import { TaskNotificationCard } from "./task-notification-card"
import { CompactSessionMarker } from "./compact-session-marker"
import { cn } from "@/lib/utils"
import { assistantPieces } from "../assistant-pieces"
import { AssistantMarkdown } from "./assistant-markdown"
import { AgentMessageDownloadAction } from "./assistant-download-action"
import { QuoteSelectable } from "./quote-selectable"
import { UserMessageContent } from "./user-message-content"
import { playControlPop } from "@/lib/motion-effects"

const MotionMessageActions = motion.create(MessageActions)

function AgentMessageCopyAction({ text, label }: { text: string; label?: string }) {
  const { t } = useTranslation()
  const [copyState, setCopyState] = React.useState<
    "idle" | "copied" | "failed"
  >("idle")
  const resetTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current)
      }
    }
  }, [])

  const tooltip =
    copyState === "copied"
      ? t("agentMessage.copied")
      : copyState === "failed"
        ? t("agentMessage.copyFailed")
        : label ?? t("agentMessage.copy")

  return (
    <MessageAction
      tooltip={tooltip}
      label={tooltip}
      onClick={(event) => {
        playControlPop(event.currentTarget)

        void writeClipboardText(text)
          .then(() => {
            setCopyState("copied")
          })
          .catch(() => {
            setCopyState("failed")
          })
          .finally(() => {
            if (resetTimerRef.current !== null) {
              window.clearTimeout(resetTimerRef.current)
            }

            resetTimerRef.current = window.setTimeout(() => {
              setCopyState("idle")
              resetTimerRef.current = null
            }, 1600)
          })
      }}
    >
      {copyState === "copied" ? (
        <CheckIcon className="size-3.5" aria-hidden="true" />
      ) : (
        <CopyIcon className="size-3.5" aria-hidden="true" />
      )}
    </MessageAction>
  )
}

function AgentMessageSplitAction({ message }: { message: AgentThreadMessage }) {
  const { t } = useTranslation()
  const { forkFrom, disabledReason } = useForkAvailability()
  const enabled = forkFrom !== undefined
  const label = enabled
    ? t("agentMessage.forkChat")
    : (disabledReason ?? t("agentMessage.forkChat"))

  const action = (
    <MessageAction
      tooltip={enabled ? label : undefined}
      label={label}
      disabled={!enabled}
      onClick={(event) => {
        if (!enabled) {
          return
        }

        playControlPop(event.currentTarget)
        forkFrom?.(message)
      }}
    >
      <SplitIcon className="size-3.5" aria-hidden="true" />
    </MessageAction>
  )

  if (enabled) {
    return action
  }

  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        {action}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

const FRESH_MESSAGE_WINDOW_MS = 2000

/** Decided once at mount: a message the user just sent rises in from the
 * composer; history restored for an existing session appears in place. */
function useIsFreshMessage(createdAt: string) {
  const [fresh] = React.useState(
    () => Date.now() - Date.parse(createdAt) < FRESH_MESSAGE_WINDOW_MS
  )
  return fresh
}

// Subscribes to the shared clock itself, so a tick re-renders only this label
// and not the memoized message around it.
function AgentMessageRelativeTime({ createdAt }: { createdAt: string }) {
  const { t, i18n } = useTranslation()
  const shouldReduceMotion = Boolean(useReducedMotion())
  const now = useSharedNow()
  const relativeTime = formatSessionRelativeTime(
    Date.parse(createdAt),
    i18n.resolvedLanguage ?? i18n.language,
    t("agentMessage.justNow"),
    now
  )

  if (!relativeTime) {
    return null
  }

  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        <motion.time
          dateTime={relativeTime.dateTime}
          className="ml-1 px-1 text-xs leading-4 text-muted-foreground"
          initial={shouldReduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
        >
          {relativeTime.label}
        </motion.time>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {relativeTime.absoluteLabel}
      </TooltipContent>
    </Tooltip>
  )
}

// Memoized so that streaming updates and thread-level state changes only
// re-render the messages whose props actually changed.
export const AgentMessageItem = React.memo(function AgentMessageItem({
  message,
  hideProcessHeader = false,
  onEditQuestion,
}: {
  onEditQuestion?: () => void
  message: AgentThreadMessage
  hideProcessHeader?: boolean
}) {
  const { t } = useTranslation()
  const shouldReduceMotion = Boolean(useReducedMotion())
  const isFresh = useIsFreshMessage(message.createdAt)
  const isStreaming = message.status === "streaming"
  const isError = message.status === "error"
  // Context menus on inline file references mount once the pointer or focus
  // reaches this message; see PopupsArmedContext.
  const [popupsArmed, setPopupsArmed] = React.useState(false)
  const armPopups = () => setPopupsArmed(true)

  if (message.status === "queued") {
    return <div role="status" className="mx-auto w-full max-w-3xl text-[13px] leading-5 text-muted-foreground">
      {t("agentMessage.activity.queued")} · {t(`agentMessage.activity.${message.queueBehavior ?? "follow-up"}`)}
    </div>
  }

  if (message.role === "user" && !message.attachments?.length) {
    if (message.modelChange) return <ModelChangeCard change={message.modelChange} />
    if (message.effortChange) return <EffortChangeCard change={message.effortChange} />
    const surface = userMessageSurface(message.content, message.compact)
    if (surface === "hidden") {
      return null
    }
    if (surface === "conversation-compacted") {
      return (
        <CompactSessionMarker
          compact={
            message.compact ?? {
              phase: "compacting",
            }
          }
        />
      )
    }
    if (surface === "session-reset") {
      return (
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
        >
          <Marker variant="separator">
            <MarkerContent>{t("agentMessage.sessionReset")}</MarkerContent>
          </Marker>
        </motion.div>
      )
    }
  }

  const replyText = message.role === "assistant" && message.status === "complete"
    ? assistantTimeline(message).map((section) => section.message.content).filter(Boolean).join("\n\n")
    : ""
  // A failed run can have a complete, useful answer before the terminal error.
  // Some terminal drivers echo that same text as the failure reason.
  const failedBlocks = isError && message.role === "assistant" ? message.blocks : undefined
  const answer = failedBlocks && answerTextBlock(failedBlocks)
  const partial = answer && answer.text.trim() === message.content.trim()
    ? failedBlocks?.filter((block) => block !== answer)
    : failedBlocks
  const body = (
    <PopupsArmedContext.Provider value={popupsArmed}>
    <Message
      from={message.role}
      className="pl-0"
      data-reply-scope={message.role === "assistant" ? "" : undefined}
      onPointerEnter={armPopups}
      onFocusCapture={armPopups}
    >
      {partial?.length ? (
        <AssistantStreamBody message={{ ...message, blocks: partial, content: "" }} isStreaming={false} hideProcessHeader />
      ) : null}
      {isError ? (
        <motion.div
          className={cn("flex flex-col items-start gap-1", message.role === "assistant" ? "mx-auto w-full max-w-3xl" : "w-fit max-w-full")}
          initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-message-error-foreground">
            <TriangleAlertIcon
              aria-hidden="true"
              className="size-3.5"
              strokeWidth={1.75}
            />
            {t(message.role === "assistant" ? "agentMessage.activity.failed" : "agentMessage.errorLabel")}
          </div>
          {message.role === "user" ? (
            <UserMessageContent key={message.renderId ?? message.id} content={message.content} attachments={message.attachments} isError />
          ) : <MessageContent
            className="message-error rounded-xl px-4 py-3"
            role="alert"
          >
            <QuoteSelectable messageRole={message.role}>{message.content}</QuoteSelectable>
          </MessageContent>}
          {message.role === "assistant" && (
            <MessageActions>
              <AgentMessageCopyAction text={message.content} label={t("agentMessage.activity.copyError")} />
              {onEditQuestion && <Button type="button" variant="ghost" size="xs" onClick={onEditQuestion}>
                {t("agentMessage.activity.editRetry")}
              </Button>}
            </MessageActions>
          )}
        </motion.div>
      ) : (
        <>
          {message.role === "user" ? (
            <UserMessageContent key={message.renderId ?? message.id} content={message.content} attachments={message.attachments} />
          ) : <MessageContent
            aria-live="polite"
            aria-busy={isStreaming || undefined}
            className="overflow-visible"
          >
            <AssistantStreamBody
              message={message}
              isStreaming={isStreaming}
              hideProcessHeader={hideProcessHeader}
            />
          </MessageContent>}
          {message.aborted && <p className="mx-auto w-full max-w-3xl text-[13px] leading-5 text-muted-foreground">{t("agentMessage.activity.aborted")}</p>}
          {replyText.trim() ? (
            <div className="mx-auto w-full max-w-3xl"><MotionMessageActions data-slot="assistant-actions" layout="position" layoutDependency={false}>
              <AgentMessageCopyAction text={replyText} label={t("richReply.copyAnswer")} />
              <AgentMessageSplitAction message={message} />
              <AgentMessageDownloadAction message={message} />
              <AgentMessageRelativeTime createdAt={message.createdAt} />
            </MotionMessageActions></div>
          ) : null}
        </>
      )}
    </Message>
    </PopupsArmedContext.Provider>
  )

  if (message.role !== "user") {
    return body
  }

  // A freshly sent message rises from the composer below it; the assistant
  // side already fades its process header in, so the two now share a rhythm.
  return (
    <motion.div
      initial={isFresh && !shouldReduceMotion ? { opacity: 0, y: 8 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: EASE_OUT }}
    >
      {body}
    </motion.div>
  )
})

function AssistantStreamBody({
  message,
  isStreaming,
  hideProcessHeader,
}: {
  message: AgentThreadMessage
  isStreaming: boolean
  hideProcessHeader: boolean
}) {
  const sections = assistantTimeline(message)
  return <div className="flex flex-col gap-3">
    {sections.map((section, index) => <motion.div key={section.id} layout="position" layoutDependency={false} className="flex flex-col gap-3">
      {section.notification ? <div className="mx-auto w-full max-w-3xl"><TaskNotificationCard notification={section.notification} /></div> : null}
      <AssistantSegment message={section.message} isStreaming={isStreaming && index === sections.length - 1}
        hideProcessHeader={hideProcessHeader || index > 0} />
    </motion.div>)}
  </div>
}

function AssistantSegment({
  message,
  isStreaming,
  hideProcessHeader,
}: {
  message: AgentThreadMessage
  isStreaming: boolean
  hideProcessHeader: boolean
}) {
  const shouldReduceMotion = Boolean(useReducedMotion())
  const pieces = assistantPieces(message)
  const hasProcess = pieces.some((piece) => piece.kind === "process")
  const showIdleHeader = isStreaming && !hideProcessHeader && !hasProcess && pieces.length === 0
  let processIndex = 0

  return (
    <div className="flex flex-col gap-3">
      {showIdleHeader ? (
        <div className="mx-auto w-full max-w-3xl"><AssistantProcess message={message} isStreaming={isStreaming} hideHeader={hideProcessHeader} /></div>
      ) : null}
      {pieces.map((piece, index) => {
        if (piece.kind === "process") {
          const header = processIndex === 0 ? hideProcessHeader : true
          processIndex += 1
          return (
            <div key={`process-${index}`} className="mx-auto w-full max-w-3xl"><AssistantProcess
              message={{
                ...message,
                blocks: piece.blocks,
                interactions: processIndex === 1 ? message.interactions : [],
                nestedAgents: processIndex === 1 ? message.nestedAgents : [],
                workflows: processIndex === 1 ? message.workflows : [],
              }}
              isStreaming={isStreaming}
              hideHeader={header}
            /></div>
          )
        }
        if (piece.text.trim() === "") return null
        return (
          <motion.div key={`answer-${index}`} data-reply="" layout="position" layoutDependency={false} className="mx-auto w-full min-w-0 max-w-3xl">
            <QuoteSelectable>
              <AssistantMarkdown
                messageId={message.transcriptUuid ?? message.id}
                className="text-[15px] leading-6 [&_p]:leading-6 [&_p+p]:mt-1"
                animated={isStreaming && !shouldReduceMotion}
                isAnimating={isStreaming}
                mode={isStreaming ? "streaming" : "static"}
              >
                {piece.text}
              </AssistantMarkdown>
            </QuoteSelectable>
          </motion.div>
        )
      })}
    </div>
  )
}
