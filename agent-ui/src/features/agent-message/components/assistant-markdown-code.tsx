"use client"

import {
  isValidElement,
  useContext,
  type ComponentProps,
  type ReactNode,
} from "react"

import { StreamdownMarkdownCode } from "@/components/ai-elements/streamdown-markdown-code"
import { useActiveSession } from "@/features/chat-session"
import { fileNameFromPath, looksLikeFilePath, normalizeFilePath, resolveAgainstCwd } from "@/lib/file-path"
import { cn } from "@/lib/utils"

import { ReplyFileLabels } from "../reply-file-labels"
import { AssistantFileReference } from "./assistant-file-reference"

const assistantInlineCodeClassName = "bg-muted/70 px-1 py-0.5 text-[0.92em]"

function collectText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") {
    return ""
  }

  if (typeof node === "string" || typeof node === "number") {
    return String(node)
  }

  if (Array.isArray(node)) {
    return node.map(collectText).join("")
  }

  if (isValidElement(node)) {
    return collectText(
      (node.props as { children?: ReactNode }).children
    )
  }

  return ""
}

type AssistantMarkdownCodeProps = ComponentProps<typeof StreamdownMarkdownCode>

export function AssistantMarkdownCode({
  className,
  children,
  ...props
}: AssistantMarkdownCodeProps) {
  const isBlock = "data-block" in props
  const { runCwd } = useActiveSession()
  const labels = useContext(ReplyFileLabels)

  if (!isBlock) {
    const text = collectText(children).trim()
    if (looksLikeFilePath(text)) {
      return (
        <AssistantFileReference
          path={resolveAgainstCwd(text, runCwd)}
          label={labels.get(normalizeFilePath(text)) ?? fileNameFromPath(text)}
          className={cn(assistantInlineCodeClassName, className)}
        />
      )
    }
  }

  return (
    <StreamdownMarkdownCode
      className={cn(!isBlock && assistantInlineCodeClassName, className)}
      deferHighlight
      {...props}
    >
      {children}
    </StreamdownMarkdownCode>
  )
}
