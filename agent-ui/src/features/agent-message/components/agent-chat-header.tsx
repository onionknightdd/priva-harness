"use client"

import * as React from "react"
import { CheckIcon, CopyIcon, HistoryIcon, LayoutListIcon, MessagesSquareIcon, MoreHorizontalIcon, SquareTerminalIcon } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { useRecordDraft } from "@/features/drafts/use-record-draft"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { PopoverTrigger } from "@/components/ui/popover"
import { UNSCOPED } from "@/features/drafts/draft-store"
import { DraftBadge } from "@/features/drafts/drafts"
import { useDraftRoute, useDraftTotal } from "@/features/drafts/draft-context"
import { useOptionalWorkspaceFiles } from "@/features/workspace/workspace-files-context"
import { useSidebar } from "@/components/ui/sidebar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  TooltipHint,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  SessionMenuItems,
  useActiveSession,
  useSessionList,
} from "@/features/chat-session"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { harnessSupportsTerminal } from "../session-view"
import { useSessionView } from "../session-view-context"
import type { UserMessageRailEntry } from "../user-message-rail"
import { SessionViewToggle } from "./session-view-toggle"
import { sessionDisplayTitle } from "@/features/sidebar/content/session-projects"
import { writeClipboardText } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

import { fitSessionTitle } from "../fit-session-title"
import { playControlPop } from "@/lib/motion-effects"

// Workspace toggle is a 32px button fixed 16px from the viewport edge.
// Header content is already inset 16px, so 40px more leaves an 8px gap
// (one step above the 4px icon gap) when the panel is closed.
// When the panel is docked, drop that offset: the header ends at the divider
// and the existing 16px inset matches the button's right-4 edge margin.
const VIEW_TOGGLE_CLOSED_OFFSET = "mr-10"

const renameTransition = {
  type: "spring" as const,
  stiffness: 420,
  damping: 34,
  mass: 0.75,
}

type CopyState = "idle" | "copied" | "failed"

/** Copies the session ID and reports the outcome for a moment. */
function useSessionIdCopy(sessionId: string) {
  const { t } = useTranslation()
  const [copyState, setCopyState] = React.useState<CopyState>("idle")
  const resetTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current)
      }
    }
  }, [])

  const copy = React.useCallback(() => {
    void writeClipboardText(sessionId)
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
  }, [sessionId])

  const label =
    copyState === "copied"
      ? t("agentMessage.copied")
      : copyState === "failed"
        ? t("agentMessage.copyFailed")
        : t("agentMessage.copySessionId")

  return { copy, copyState, label }
}

function SessionIdCopyIcon({ copyState }: { copyState: CopyState }) {
  return copyState === "copied" ? (
    <CheckIcon className="size-3.5" aria-hidden="true" />
  ) : (
    <CopyIcon className="size-3.5" aria-hidden="true" />
  )
}

function SessionIdCopyButton({ sessionId }: { sessionId: string }) {
  const { copy, copyState, label } = useSessionIdCopy(sessionId)

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="shrink-0"
            aria-label={label}
            onClick={(event) => {
              playControlPop(event.currentTarget)
              copy()
            }}
          />
        }
      >
        <SessionIdCopyIcon copyState={copyState} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** The phone header has no room for the button, so the action joins the menu.
 * The menu stays open on click to show whether the copy worked. */
function SessionIdCopyMenuItem({ sessionId }: { sessionId: string }) {
  const { copy, copyState, label } = useSessionIdCopy(sessionId)

  return (
    <DropdownMenuItem closeOnClick={false} onClick={copy}>
      <SessionIdCopyIcon copyState={copyState} />
      <span aria-live="polite">{label}</span>
    </DropdownMenuItem>
  )
}

export function AgentChatHeader() {
  const { t } = useTranslation()
  const { isMobile, state } = useSidebar()
  const workspaceDocked = !isMobile && state === "expanded"
  const [entries, setEntries] = React.useState<UserMessageRailEntry[]>([])
  const { runHarnessId } = useHarness()
  const { setView, view, canOpenTerminal, history, details } = useSessionView()
  const { setLayout } = details
  const headerRef = React.useRef<HTMLDivElement>(null)
  const [compact, setCompact] = React.useState(false)
  const headerClass = cn("flex min-w-0 flex-1 items-center gap-2", !workspaceDocked && VIEW_TOGGLE_CLOSED_OFFSET)
  const shouldReduceMotion = Boolean(useReducedMotion())
  const { activeSession } = useActiveSession()
  const { rename } = useSessionList()
  const untitled = t("sidebar.projects.untitledSession")
  const title = activeSession
    ? sessionDisplayTitle(activeSession, untitled)
    : ""
  React.useLayoutEffect(() => {
    const header = headerRef.current
    if (!header) return
    const measure = () => {
      const narrow = header.clientWidth < 260
      setCompact(narrow)
      // Two 3rem gutters + 48rem conversation + 17.5rem card + 1rem inset.
      const width = header.closest("header")?.clientWidth ?? header.clientWidth
      const fits = width >= 72.5 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
      setLayout(isMobile || narrow ? "sheet" : !workspaceDocked && fits ? "inline" : "popover")
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    return () => observer.disconnect()
  }, [activeSession?.sessionId, isMobile, workspaceDocked, setLayout])
  const { session } = useDraftRoute()
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState(title)
  const recovery = useRecordDraft<string>("form", editing ? "title" : undefined, setDraft, { scope: session })
  const [displayTitle, setDisplayTitle] = React.useState(title)
  const titleRef = React.useRef<HTMLHeadingElement>(null)
  const titleMeasureRef = React.useRef<HTMLSpanElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const skipBlurCommitRef = React.useRef(false)

  React.useLayoutEffect(() => {
    const heading = titleRef.current
    const text = titleMeasureRef.current
    if (!heading || !text) return

    const measure = () => {
      // Use the limit rather than the current title width so a short title can grow.
      const availableWidth = Number.parseFloat(getComputedStyle(heading).maxWidth)
      const nextTitle = fitSessionTitle(title, availableWidth, (candidate) => {
        text.textContent = candidate
        return text.getBoundingClientRect().width
      })
      // Observe the full title so font changes can expand or shorten the visible prefix.
      text.textContent = title
      setDisplayTitle(nextTitle)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(heading)
    observer.observe(text)
    return () => observer.disconnect()
  }, [title, editing])

  React.useEffect(() => {
    setEditing(false)
    setDraft(title)
  }, [activeSession?.sessionId, title])

  React.useEffect(() => {
    if (!editing) {
      return
    }

    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })

    return () => window.cancelAnimationFrame(frame)
  }, [editing])

  const stopEditing = (commit: boolean) => {
    if (!activeSession) {
      setEditing(false)
      return
    }

    const nextTitle = draft.trim()
    skipBlurCommitRef.current = true
    setEditing(false)

    if (!commit || !nextTitle || nextTitle === title) {
      recovery.clear()
      setDraft(title)
      return
    }

    void rename(activeSession.sessionId, nextTitle).then(recovery.clear)
  }

  const files = useOptionalWorkspaceFiles()
  const pending = useDraftTotal(session)
  const badge = <DraftBadge scope={session} count={session === UNSCOPED || details.open || files?.viewingDrafts ? 0 : pending} className="absolute -top-1 -right-1" />
  const label = t("agentMessage.details.title")
  const toggle = (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label}
      aria-expanded={details.open}
      className="relative h-[26px] w-7 rounded-md aria-expanded:bg-tabs-background"
      onClick={details.mode === "inline" ? (event) => details.setOpen(!details.open, event.detail === 0) : undefined}>
      <LayoutListIcon aria-hidden="true" />{badge}
    </Button>
  )
  return (
    <div ref={headerRef} className={headerClass}>
      {!activeSession ? null : editing ? (
        <motion.div
          className="grid w-fit max-w-full min-w-0 items-center"
          initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={shouldReduceMotion ? { duration: 0 } : renameTransition}
        >
          <span
            aria-hidden="true"
            className="invisible col-start-1 row-start-1 whitespace-pre px-2 text-sm font-medium"
          >
            {draft || " "}
          </span>
          <Input
            ref={inputRef}
            value={draft}
            aria-label={t("sidebar.projects.renameSession")}
            className="col-start-1 row-start-1 h-7 min-w-8 border-0 bg-muted px-2 text-sm font-medium shadow-none focus-visible:border-0 focus-visible:ring-0 dark:bg-muted"
            onChange={(event) => { setDraft(event.target.value); recovery.save(event.target.value) }}
            onBlur={() => {
              if (skipBlurCommitRef.current) {
                skipBlurCommitRef.current = false
                return
              }

              stopEditing(true)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                stopEditing(true)
              }
              if (event.key === "Escape") {
                event.preventDefault()
                stopEditing(false)
              }
            }}
          />
        </motion.div>
      ) : (
        <div className="flex min-w-0 items-center gap-1.5">
          <TooltipHint content={title}>
            <h1
              ref={titleRef}
              aria-label={title}
              className="relative w-fit max-w-[160px] min-w-0 cursor-text truncate text-sm font-medium"
              onDoubleClick={() => {
                skipBlurCommitRef.current = false
                setDraft(title)
                setEditing(true)
              }}
            >
              {displayTitle}
              <span aria-hidden="true" className="pointer-events-none invisible absolute inset-0 overflow-hidden">
                <span ref={titleMeasureRef} className="inline-block whitespace-nowrap" />
              </span>
            </h1>
          </TooltipHint>
        </div>
      )}
      {!editing && (activeSession || (details.available && details.mode === "sheet")) ? (
        <div className="flex shrink-0 items-center">
          {!activeSession || isMobile || compact ? null : (
            <SessionIdCopyButton sessionId={activeSession.sessionId} />
          )}
          <DropdownMenu onOpenChange={(open) => {
            if (!open) return
            const current = history.current
            setEntries(current && view === "chat" && !current.railVisible() ? current.entries : [])
          }}>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="relative size-10 md:size-7"
                  aria-label={t("common.more")}
                />
              }
            >
              <MoreHorizontalIcon className="size-3.5" aria-hidden="true" />{details.mode === "sheet" && badge}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="bottom" className="w-fit">
              {details.mode === "sheet" && (
                <DropdownMenuItem onClick={() => details.setOpen(true)}>
                  <LayoutListIcon /> {label}
                </DropdownMenuItem>
              )}
              {compact && harnessSupportsTerminal(runHarnessId) && (
                <>
                  <DropdownMenuItem onClick={() => setView("chat")}>
                    <MessagesSquareIcon /> {t("agentMessage.view.chat")} {view === "chat" && <CheckIcon className="ml-auto" />}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!canOpenTerminal} onClick={() => setView("terminal")}>
                    <SquareTerminalIcon /> {t("agentMessage.view.terminal")} {view === "terminal" && <CheckIcon className="ml-auto" />}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              {entries.length > 1 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger><HistoryIcon /> {t("agentMessage.activity.questions")}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-[60dvh] w-60 max-w-[80vw] overflow-y-auto">
                    {entries.map((entry, index) => (
                      <DropdownMenuItem key={entry.id} onClick={() => history.current?.jump(entry)}>
                        <span className="text-xs text-muted-foreground tabular-nums">{index + 1}</span>
                        <span className="truncate">{entry.label || t("agentMessage.promptLabel")}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {activeSession && (isMobile || compact) ? (
                <>
                  <SessionIdCopyMenuItem sessionId={activeSession.sessionId} />
                  <DropdownMenuSeparator />
                </>
              ) : null}
              {activeSession && <SessionMenuItems session={activeSession} />}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {details.available && details.mode !== "sheet" && (
          <TooltipHint content={label}>
            {details.mode === "inline" ? toggle : <PopoverTrigger handle={details.handle} render={toggle} />}
          </TooltipHint>
        )}
        {(!details.available || !compact) && <SessionViewToggle />}
      </div>
    </div>
  )
}
