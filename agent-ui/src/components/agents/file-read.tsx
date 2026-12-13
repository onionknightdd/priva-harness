"use client"

import {
  ChevronDown,
  FileScan,
  LoaderCircle,
} from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { useTranslation } from "react-i18next"

import { AgentDisclosure } from "@/components/agents/agent-disclosure"
import { ActionSwapRollText } from "@/components/motion/action-swap-roll"
import { OverflowMarquee } from "@/components/motion/overflow-marquee"
import { CodeBlock } from "@/components/agents/code-block"
import type { AgentCodeLanguage } from "@/components/agents/agent-code"
import { StatusGlyphSwap } from "@/components/agents/status-glyph-swap"
import { ToolResultStatusIndicator } from "@/components/agents/tool-result"
import { SPRING_SWAP } from "@/lib/ease"
import { focusRing } from "@/lib/surfaces"
import { cn } from "@/lib/utils"

export type FileReadStatus = "streaming" | "complete" | "error"

export type FileReadView =
  | { kind: "text"; content: string; startLine: number }
  | { kind: "image"; preview: ReactNode }

export interface FileReadProps {
  file: ReactNode
  view?: FileReadView | (() => FileReadView | undefined)
  icon?: ReactNode
  tool?: ReactNode
  status?: FileReadStatus
  language?: AgentCodeLanguage
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  collapseOnComplete?: boolean
  collapseDelayMs?: number
  maxHeight?: number
  className?: string
}

export function FileRead({
  file,
  view,
  icon,
  tool = "Read",
  status = "streaming",
  language = "text",
  open,
  defaultOpen = false,
  onOpenChange,
  collapseOnComplete = true,
  collapseDelayMs = 720,
  maxHeight = 220,
  className,
}: FileReadProps) {
  const { t } = useTranslation()
  const [headerHovered, setHeaderHovered] = useState(false)
  const reduce = useReducedMotion() ?? false
  const baseId = useId()
  const triggerId = `${baseId}-trigger`
  const contentId = `${baseId}-content`
  const previousStatus = useRef(status)
  const [internalOpen, setInternalOpen] = useState(defaultOpen)
  const currentOpen = open ?? internalOpen
  const streaming = status === "streaming"

  const setOpen = useCallback(
    (next: boolean) => {
      if (open === undefined) setInternalOpen(next)
      onOpenChange?.(next)
    },
    [onOpenChange, open]
  )

  useEffect(() => {
    let closeTimer: number | undefined
    if (
      previousStatus.current === "streaming" &&
      status !== "streaming" &&
      collapseOnComplete
    ) {
      const delay = reduce ? 0 : collapseDelayMs
      if (delay <= 0) {
        setOpen(false)
      } else {
        closeTimer = window.setTimeout(() => {
          setOpen(false)
        }, delay)
      }
    }
    previousStatus.current = status
    return () => {
      if (closeTimer !== undefined) {
        window.clearTimeout(closeTimer)
      }
    }
  }, [collapseDelayMs, collapseOnComplete, reduce, setOpen, status])

  return (
    <div
      data-state={status}
      aria-busy={streaming}
      className={cn("w-full min-w-0 text-ui", className)}
    >
      <div className="group/item relative flex w-fit max-w-full min-h-0 items-center gap-1"
        data-tool-status={streaming ? "running" : status === "error" ? "error" : "success"}
        onPointerEnter={(event) => { if (event.pointerType === "mouse" && window.matchMedia("(hover: hover)").matches) setHeaderHovered(true) }}
        onPointerLeave={() => setHeaderHovered(false)}>
        <button
          id={triggerId}
          type="button"
          aria-expanded={currentOpen}
          aria-controls={contentId}
          onClick={() => setOpen(!currentOpen)}
          className={cn("absolute inset-0 z-0 cursor-pointer rounded-md", focusRing)}
        >
          <span className="sr-only">
            {currentOpen ? t("common.collapse") : t("common.expand")}
          </span>
        </button>
        <div className="pointer-events-none relative z-10 flex min-w-0 items-center gap-1 py-0.5">
          {icon ?? <FileScan aria-hidden className="me-[0.25em] block size-[1em] shrink-0 text-muted-foreground/70" />}
          <span data-tool-text className="flex min-w-0 flex-1 items-center gap-2 leading-none">
            {tool ? (
              <span className="shrink-0 font-normal text-muted-foreground/70">
                {typeof tool === "string" || typeof tool === "number" ? (
                  <ActionSwapRollText value={String(tool)}>
                    {tool}
                  </ActionSwapRollText>
                ) : (
                  tool
                )}
              </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate font-normal text-muted-foreground/70">
              {typeof file === "string" ? <OverflowMarquee active={headerHovered}>{file}</OverflowMarquee> : file}
            </span>
          </span>
          {streaming ? (
            <StatusGlyphSwap
              swapKey={status}
              pop={false}
              className="size-[1em] shrink-0 text-muted-foreground/60"
            >
              <LoaderCircle
                aria-label={t("toolCard.readingFile")}
                className={cn("size-[1em]", !reduce && "animate-spin-fast")}
              />
            </StatusGlyphSwap>
          ) : status === "error" ? <ToolResultStatusIndicator status="error" /> : null}
          <motion.span
            aria-hidden="true"
            animate={{ rotate: currentOpen ? 180 : 0 }}
            transition={reduce ? { duration: 0 } : SPRING_SWAP}
            className="grid size-[1em] shrink-0 place-items-center text-muted-foreground/70 opacity-0 transition-[opacity,transform] duration-200 group-hover/item:opacity-100 group-focus-within/item:opacity-100 motion-reduce:transition-none"
          >
            <ChevronDown className="size-[1em]" />
          </motion.span>
        </div>
      </div>

      <AgentDisclosure
        id={contentId}
        role="region"
        aria-labelledby={triggerId}
        open={currentOpen && !!view}
      >
        <FileReadBody view={view} language={language} status={status} maxHeight={maxHeight} />
      </AgentDisclosure>
    </div>
  )
}

// AgentDisclosure mounts the body on first open and retains it through later collapses.
function FileReadBody({ view, language, status, maxHeight }: Pick<FileReadProps, "view" | "language" | "status" | "maxHeight">) {
  const detail = typeof view === "function" ? view() : view
  return (
    <div className="pt-[10px] pl-[calc(1em+0.25rem)] text-sm">
      {detail?.kind === "text" ? (
        <div className="pl-[4px]" data-message-selectable="assistant">
          <CodeBlock
            code={detail.content}
            language={language}
            status={status === "streaming" ? "streaming" : "complete"}
            showHeader={false}
            startLine={detail.startLine}
            maxHeight={maxHeight}
            className="rounded-xl [--tool-output-inset:var(--radius-xl)]"
          />
        </div>
      ) : null}
      {detail?.kind === "image" ? <div className="pl-[4px]">{detail.preview}</div> : null}
    </div>
  )
}
