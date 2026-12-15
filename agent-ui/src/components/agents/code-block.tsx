"use client"
// beui.dev/components/agents/code-block

import { Check, Copy, Maximize2, TextAlignStart, TextWrap, TriangleAlert } from "lucide-react"
import { ScrollArea } from "@base-ui/react/scroll-area"
import { motion, useInView, useReducedMotion } from "motion/react"
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useTranslation } from "react-i18next"

import type { AgentCodeLanguage } from "@/components/agents/agent-code"
import {
  AgentShikiLineContent,
  useAgentShikiHighlight,
} from "@/components/agents/agent-shiki"
import {
  TOOL_OUTPUT_INSET_CLASS,
  TOOL_OUTPUT_INSET_X_CLASS,
} from "@/components/agents/tool-output-frame"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { FileTypeIcon } from "@/features/file-browser/components/file-type-icon"
import { writeClipboardText } from "@/lib/clipboard"
import { languageFromPath } from "@/lib/language-from-path"
import { SPRING_PRESS } from "@/lib/ease"
import { focusRing } from "@/lib/surfaces"
import { cn } from "@/lib/utils"
import { TooltipHint } from "@/components/ui/tooltip"

export type CodeBlockStatus = "streaming" | "complete"

export interface CodeBlockProps {
  code: string
  language?: AgentCodeLanguage
  filename?: ReactNode
  status?: CodeBlockStatus
  showHeader?: boolean
  showLineNumbers?: boolean
  startLine?: number
  highlightLines?: number[]
  maxHeight?: number | string
  wrap?: boolean
  onWrapChange?: (wrap: boolean) => void
  copyable?: boolean
  expandable?: boolean
  deferHighlight?: boolean
  onCopy?: () => void | Promise<void>
  className?: string
  contentClassName?: string
  lineNumberLeftPad?: number
}

export function CodeBlock({
  code,
  language = "text",
  filename,
  status = "complete",
  showHeader = true,
  showLineNumbers = true,
  startLine = 1,
  highlightLines = [],
  maxHeight = 280,
  wrap: controlledWrap,
  onWrapChange,
  copyable = true,
  expandable = false,
  deferHighlight = false,
  onCopy,
  className,
  contentClassName,
  lineNumberLeftPad = 0,
}: CodeBlockProps) {
  const { t } = useTranslation()
  const reduce = useReducedMotion() ?? false
  const viewportRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<Element>(null)
  const scrollRoot = useRef<Element>(null)
  const observeHighlight = useCallback((block: HTMLDivElement | null) => {
    // A reply is exported as a whole, including blocks above its actions.
    // Resolve the margin against the nested chat viewport when present.
    const reply = block?.closest("[data-reply-scope]")
    highlightRef.current = reply ?? block
    scrollRoot.current = reply?.closest('[data-slot="message-scroller-viewport"]') ?? null
  }, [])
  const nearViewport = useInView(highlightRef, { root: scrollRoot, once: true, margin: "200px" })
  const copyTimer = useRef<number | undefined>(undefined)
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle")
  const [overflow, setOverflow] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const follow = useRef(true)
  const copied = copyState === "copied"
  const [internalWrap, setInternalWrap] = useState(false)
  const wrap = controlledWrap ?? internalWrap
  const streaming = status === "streaming"
  const highlighted = useAgentShikiHighlight(code, language, {
    enabled: !deferHighlight || streaming || nearViewport,
    preserveSelection: deferHighlight ? viewportRef : undefined,
  })
  const emphasized = useMemo(
    () => new Set(highlightLines),
    [highlightLines]
  )
  let offset = 0
  const lines = code.split("\n").map((content) => {
    const line = { content, offset }
    offset += content.length + 1
    return line
  })
  const lastLine = startLine + Math.max(lines.length, 1) - 1
  const lineDigits = showLineNumbers
    ? String(Math.max(startLine, lastLine, 1)).length
    : 0
  const shikiLines =
    highlighted !== null && highlighted.lines.length === lines.length
      ? highlighted.lines
      : undefined
  const copyLabel = copied ? t("common.copied") : copyState === "failed" ? t("common.copyFailed") : t("common.copyCode")
  const showCopy = copyable || Boolean(onCopy)

  useEffect(
    () => () => {
      if (copyTimer.current) {
        window.clearTimeout(copyTimer.current)
      }
    },
    []
  )

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const pre = viewport?.querySelector("pre")
    if (!viewport || !pre || !expandable || !showHeader || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      setOverflow(viewport.scrollWidth > viewport.clientWidth + 1 || viewport.scrollHeight > viewport.clientHeight + 1)
    })
    observer.observe(viewport)
    observer.observe(pre)
    return () => observer.disconnect()
  }, [expandable, showHeader])

  useLayoutEffect(() => {
    const viewport = viewportRef.current

    if (!viewport || !streaming || !follow.current) {
      return
    }

    const frame = requestAnimationFrame(() => {
      if (!follow.current || viewport.scrollHeight <= viewport.clientHeight) {
        return
      }

      if (typeof viewport.scrollTo === "function") {
        viewport.scrollTo({
          top: viewport.scrollHeight,
          behavior: "instant",
        })
      } else {
        viewport.scrollTop = viewport.scrollHeight
      }
    })

    return () => cancelAnimationFrame(frame)
  }, [code, streaming])

  const handleCopy = useCallback(async () => {
    try {
      if (onCopy) {
        await onCopy()
      } else {
        await writeClipboardText(code)
      }

      setCopyState("copied")
    } catch {
      setCopyState("failed")
    }
    window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopyState("idle"), 1600)
  }, [code, onCopy])

  const showLanguage = typeof filename === "string" && language !== "text" && languageFromPath(filename) === "text"
  const wrapButton = <CodeWrapButton wrap={wrap} onChange={next => {
    if (controlledWrap === undefined) setInternalWrap(next)
    onWrapChange?.(next)
  }} />
  const copyButton = showCopy ? (
    <TooltipHint content={copyLabel}>
      <motion.button
        type="button"
        data-export-hide=""
        aria-label={copyLabel}
        onClick={() => {
          void handleCopy()
        }}
        whileTap={reduce ? undefined : { scale: 0.9 }}
        transition={SPRING_PRESS}
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground pointer-coarse:size-10",
          focusRing
        )}
      >
        {copyState === "failed" ? <TriangleAlert className="size-4 text-destructive" /> : copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      </motion.button>
    </TooltipHint>
  ) : null

  return (
    <div
      ref={deferHighlight ? observeHighlight : undefined}
      data-slot="agent-code-block"
      data-state={status}
      aria-busy={streaming}
      className={cn(
        "w-full min-w-0 overflow-hidden rounded-xl bg-tool-output text-sm @container/code [--tool-output-inset:var(--radius-2xl)]",
        className
      )}
    >
      {showHeader ? (
        <div
          className={cn(
            "flex min-w-0 items-center gap-2 border-b border-foreground/[0.06] py-[calc(4rem/9)]",
            TOOL_OUTPUT_INSET_X_CLASS
          )}
        >
          {typeof filename === "string" && <FileTypeIcon name={filename} className="size-4 shrink-0" />}
          <span className={cn("min-w-0 truncate text-[13px] font-medium", filename ? "font-code" : "text-muted-foreground")}>
            {filename || language}
          </span>
          {showLanguage && <span className="max-w-1/4 truncate text-xs text-muted-foreground">{language}</span>}
          <div data-export-hide="" className="ml-auto flex shrink-0 items-center gap-0.5 text-muted-foreground">
            {overflow && <span className="mr-1 text-xs tabular-nums @max-[270px]/code:hidden">{t("richReply.lines", { count: lines.length })}</span>}
            {wrapButton}
            {copyButton}
            {(overflow || expanded) && (
              <Dialog open={expanded} onOpenChange={setExpanded}>
                <TooltipHint content={t("richReply.expandCode")}>
                  <DialogTrigger render={<Button variant="ghost" size="icon-sm" className="pointer-coarse:size-10"
                    aria-label={t("richReply.expandCode")}><Maximize2 /></Button>} />
                </TooltipHint>
                <DialogContent className="max-h-[94dvh] gap-3 overflow-hidden p-3 sm:max-w-[min(94vw,72rem)]">
                  <DialogTitle className="truncate pr-12 pl-2 text-sm">{filename || language}</DialogTitle>
                  <CodeBlock code={code} language={language} showHeader={false} showLineNumbers={showLineNumbers}
                    highlightLines={highlightLines} startLine={startLine} maxHeight="68dvh"
                    wrap={wrap} copyable={false} />
                  <div className="flex items-center justify-end gap-2">
                    <Button size="sm" variant="ghost" aria-pressed={wrap} onClick={() => {
                      if (controlledWrap === undefined) setInternalWrap(!wrap)
                      onWrapChange?.(!wrap)
                    }}><TextWrap />{t("common.wrapCode")}</Button>
                    {copyButton}
                  </div>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </div>
      ) : null}

      <div className={cn(TOOL_OUTPUT_INSET_CLASS, contentClassName)}>
        <ScrollArea.Root className="group/code-scroll relative">
          <ScrollArea.Viewport
            ref={viewportRef}
            data-slot="code-block-viewport"
            role={streaming ? "log" : undefined}
            aria-live={streaming ? "polite" : undefined}
            onScroll={(event) => {
              const el = event.currentTarget
              follow.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 4
            }}
            className={cn("reading-scroll w-full outline-none", focusRing)}
            style={{ maxHeight }}
          >
            <ScrollArea.Content
              render={<pre />}
              style={{ minWidth: wrap ? "100%" : "fit-content" }}
              className={cn(
                "agent-shiki shiki agent-code-content m-0 font-code text-(length:--text-code) font-light leading-5 text-foreground/85",
                wrap
                  ? "w-full agent-shiki-wrap whitespace-normal"
                  : "inline-block min-w-full whitespace-normal"
              )}
            >
              <code className="block font-code">
                {lines.map((line, index) => {
                  const lineNumber = startLine + index
                  return (
                    <span
                      key={line.offset}
                      className={cn(
                        "flex min-h-5 min-w-full",
                        emphasized.has(index + 1) && "bg-blue-500/[0.07]"
                      )}
                    >
                      {showLineNumbers ? (
                        <span
                          className="shrink-0 select-none pr-3 text-right tabular-nums text-muted-foreground/65"
                          style={{
                            width:
                              lineNumberLeftPad > 0
                                ? `calc(${String(lineDigits)}ch + 0.75rem + ${String(lineNumberLeftPad)}px)`
                                : `calc(${String(lineDigits)}ch + 0.75rem)`,
                            paddingLeft:
                              lineNumberLeftPad > 0
                                ? `${String(lineNumberLeftPad)}px`
                                : undefined,
                          }}
                        >
                          {lineNumber}
                        </span>
                      ) : null}
                      <AgentShikiLineContent
                        line={shikiLines?.[index]}
                        fallback={line.content}
                        className={cn(
                          showLineNumbers ? "pl-2" : undefined,
                          wrap
                            ? "whitespace-pre-wrap wrap-anywhere"
                            : "whitespace-pre"
                        )}
                      />
                    </span>
                  )
                })}
              </code>
            </ScrollArea.Content>
          </ScrollArea.Viewport>
          {(["vertical", "horizontal"] as const).map((orientation) => (
            <ScrollArea.Scrollbar
              key={orientation}
              orientation={orientation}
              data-slot="code-block-scrollbar"
              // Place the horizontal track in the outer padding, below the code.
              style={{ bottom: orientation === "horizontal" ? "calc(var(--spacing) * -2)" : 0 }}
              className="z-10 flex select-none p-0.5 opacity-0 transition-opacity duration-150 data-hovering:opacity-100 data-scrolling:opacity-100 group-has-[:focus-visible]/code-scroll:opacity-100 motion-reduce:transition-none data-[orientation=vertical]:w-2 data-[orientation=horizontal]:h-2 data-[orientation=horizontal]:flex-col"
            >
              <ScrollArea.Thumb className="relative flex-1 rounded-full bg-muted-foreground/40" />
            </ScrollArea.Scrollbar>
          ))}
          <ScrollArea.Corner style={{ bottom: "calc(var(--spacing) * -2)" }} />
          {!showHeader && showCopy ? (
            <div data-export-hide="" className="absolute top-0 right-0 flex rounded-lg bg-tool-output/95 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover/code-scroll:opacity-100 focus-within:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100">
              {wrapButton}
              {copyButton}
            </div>
          ) : null}
        </ScrollArea.Root>
      </div>
    </div>
  )
}


export function CodeWrapButton({ wrap, onChange }: { wrap: boolean; onChange: (wrap: boolean) => void }) {
  const { t } = useTranslation()
  return (
    <TooltipHint content={t(wrap ? "common.disableCodeWrap" : "common.enableCodeWrap")}>
      <Button variant="ghost" size="icon-sm" aria-label={t("common.wrapCode")} aria-pressed={wrap}
        onClick={() => onChange(!wrap)}
        className="hover:bg-background/70 aria-pressed:bg-background/70 aria-pressed:text-foreground pointer-coarse:size-10">
        {wrap ? <TextWrap aria-hidden="true" className="size-4" /> : <TextAlignStart aria-hidden="true" className="size-4" />}
      </Button>
    </TooltipHint>
  )
}
