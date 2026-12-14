import { useState, type CSSProperties, type ReactNode } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useTranslation } from "react-i18next"
import { EASE_OUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import type { ChangeMark, SheetChanges } from "./office-view"
import "./office-feedback.css"

type ProjectedMark = {
  id: string | number
  mark: ChangeMark
  style: CSSProperties & { left: number; top: number }
}

export function OfficeChangeMarks({ marks = [], count = marks.length }: { marks?: ProjectedMark[]; count?: number }) {
  // Diff order can follow XML IDs rather than the visible reading order.
  const ordered = [...marks].sort((a, b) => a.style.top - b.style.top || a.style.left - b.style.left)
  return (
    <AnimatePresence>
      {ordered.map(({ id, mark, style }, index) => (
        <OfficeChangeMark key={id} mark={mark} style={style} order={index} count={count} />
      ))}
    </AnimatePresence>
  )
}

export function OfficeChangeMark({ mark, style, order, count, showLabel = true }: {
  mark: ChangeMark; style: CSSProperties; order: number; count: number; showLabel?: boolean
}) {
  const { t } = useTranslation()
  const reduced = useReducedMotion()
  // Scrolling can reorder visible marks. Keep an in-flight sweep on its original timeline.
  const [delay] = useState(() => order * Math.min(60, 300 / Math.max(1, count - 1)))
  return (
    <motion.span data-office-change={mark.removed ? "removed" : "updated"} aria-hidden="true"
      initial={false} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.18, ease: EASE_OUT }}
      className="pointer-events-none absolute z-10" style={{ ...style, animationDelay: `${delay}ms` }}>
      <span className={cn(
        "office-change-highlight absolute inset-0 overflow-clip rounded-xs border-2 ring-1 ring-inset ring-white/60",
        mark.removed ? "border-dashed border-destructive bg-destructive/10 text-destructive/40"
          : "border-blue-500/80 bg-blue-500/15 text-blue-500/40")} />
      {showLabel && (mark.annotation || mark.removed) && <span className={cn(
        "office-change-label absolute -top-5 left-0 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-[10px] font-medium text-white shadow-xs",
        mark.removed ? "bg-destructive" : "bg-blue-600")}>
        {mark.removed && t("filePreview.officeUpdates.removed")}
        {mark.removed && mark.annotation && " · "}
        {mark.annotation && t("filePreview.officeUpdates.annotation", { index: mark.annotation })}
      </span>}
    </motion.span>
  )
}

// A changed tab may be outside the horizontal viewport. Keep the active tab in view.
export function SheetChangeSummary({ sheets }: { sheets: SheetChanges }) {
  const { t } = useTranslation()
  const added = sheets.added.size, removed = sheets.removed.length
  if (!added && !removed) return null
  let summary: string
  if (added + removed > 1) {
    summary = [t("filePreview.spreadsheetSheets"), added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(" ")
  } else {
    summary = added ? t("filePreview.officeUpdates.addedSheet", { name: [...sheets.added][0] })
      : t("filePreview.officeUpdates.removedSheet", { name: sheets.removed[0].name })
  }
  return <>
    <span aria-hidden="true" className={cn("office-change-highlight absolute inset-0 -z-10 overflow-clip rounded-[inherit]",
      added ? "text-blue-500/30" : "text-destructive/30")} />
    <span className="wrap-anywhere"> · {summary}</span>
  </>
}

export function OfficeNotice({ message, annotating = false, workbook = false, children }: {
  message: string; annotating?: boolean; workbook?: boolean; children?: ReactNode
}) {
  const reduced = useReducedMotion()
  return (
    <motion.div role="status" data-office-notice initial={{ opacity: reduced ? 1 : 0 }}
      animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.18, ease: EASE_OUT }}
      className={cn("pointer-events-none absolute inset-x-2 z-20 mx-auto w-fit max-w-[calc(100%-1rem)] rounded-xl border border-border bg-popover/95 px-3 py-1.5 text-center text-xs text-popover-foreground shadow-md",
        annotating ? workbook ? "bottom-28" : "bottom-20" : workbook ? "bottom-14" : "bottom-3")}>
      {message}{children}
    </motion.div>
  )
}
