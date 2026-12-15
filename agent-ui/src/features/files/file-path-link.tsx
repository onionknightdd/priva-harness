import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { motion, useReducedMotion } from "motion/react"
import { OverflowMarquee } from "@/components/motion/overflow-marquee"
import { useTranslation } from "react-i18next"

import { FileTypeIcon } from "@/features/file-browser/components/file-type-icon"
import { useOptionalWorkspaceFiles, type OpenFileInWorkspaceOptions } from "@/features/workspace/workspace-files-context"
import { fileNameFromPath } from "@/lib/file-path"
import { focusRing } from "@/lib/surfaces"
import { cn } from "@/lib/utils"

import { useFileExists } from "./use-file-exists"
import { TooltipHint } from "@/components/ui/tooltip"

const MotionFileButton = motion.create(ButtonPrimitive)

export function FilePathLink({
  path,
  label,
  tooltip,
  showIcon = false,
  recheckKey,
  variant = "text",
  marquee = false,
  wrap = false,
  className,
  openOptions,
}: {
  path: string
  label: string
  tooltip?: string
  showIcon?: boolean
  recheckKey?: string
  variant?: "text" | "code"
  marquee?: boolean
  wrap?: boolean
  className?: string
  openOptions?: OpenFileInWorkspaceOptions
}) {
  const { t } = useTranslation()
  const shouldReduceMotion = Boolean(useReducedMotion())
  const workspaceFiles = useOptionalWorkspaceFiles()
  const exists = useFileExists(path, recheckKey)
  const canOpen = exists === true && workspaceFiles !== null && path.trim() !== ""
  const openLabel = t("agentMessage.openFile", { name: label })

  const icon = showIcon ? (
    <FileTypeIcon
      name={fileNameFromPath(path)}
      path={path}
      className={cn("size-[1em]", wrap ? "me-0.5 inline-block align-text-bottom" : "block")}
    />
  ) : null
  const text = marquee && !wrap ? (
    <OverflowMarquee className="flex-1">{label}</OverflowMarquee>
  ) : (
    <span className={wrap ? "whitespace-normal wrap-anywhere" : "min-w-0 truncate"}>{label}</span>
  )
  const linkBox = cn(
    "text-left font-normal leading-normal",
    wrap ? "inline whitespace-normal wrap-anywhere" : "inline-flex max-w-full min-w-0 items-center gap-0.5 align-middle"
  )
  // Inline code supplies chip padding. Override it for both states so the
  // label and surrounding lines stay in place as the link becomes clickable.
  const linkClassName = cn(linkBox, className, "bg-transparent p-0")

  const content = canOpen ? (
    <MotionFileButton
      // Native buttons form an atomic inline box even with display:inline.
      // Base UI supplies button semantics and keyboard activation on a span.
      render={wrap ? <span /> : undefined}
      nativeButton={!wrap}
      type={wrap ? undefined : "button"}
      aria-label={openLabel}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        workspaceFiles.openFileInWorkspace(path, openOptions)
      }}
      whileTap={wrap || shouldReduceMotion ? undefined : { scale: 0.98 }}
      transition={{ duration: shouldReduceMotion ? 0 : 0.16 }}
      className={cn(
        linkClassName,
        "pointer-events-auto outline-none",
        "cursor-pointer underline-offset-2",
        wrap && "transition-opacity duration-150 active:opacity-80 motion-reduce:transition-none",
        focusRing,
        variant === "code"
          ? "text-sky-700 underline decoration-sky-700/50 hover:decoration-sky-700 dark:text-sky-400 dark:decoration-sky-400/50 dark:hover:decoration-sky-400"
          : "hover:underline"
      )}
    >
      {icon}
      {text}
    </MotionFileButton>
  ) : exists === undefined ? (
    <span className={linkClassName}>
      {icon}
      {text}
    </span>
  ) : variant === "code" ? (
    <code className={cn("rounded bg-muted px-1.5 py-0.5 font-mono text-[1em]", showIcon && linkBox, className)}>
      {showIcon ? <>{icon}{text}</> : label}
    </code>
  ) : (
    <span className={cn(showIcon ? linkBox : marquee && "inline-block max-w-full min-w-0 truncate align-middle", className)}>
      {showIcon ? <>{icon}{text}</> : label}
    </span>
  )

  return (
    <TooltipHint content={tooltip ?? (canOpen ? openLabel : undefined)}>
      {/* Keep the native hover target mounted when the existence check replaces
          plain text with a button; Base UI attaches listeners to this element. */}
      <span className={wrap ? "inline" : "inline-flex max-w-full min-w-0 align-middle"}>
        {content}
      </span>
    </TooltipHint>
  )
}
