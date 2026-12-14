import type { CSSProperties } from "react"
import { motion, useReducedMotion } from "motion/react"
import { useTranslation } from "react-i18next"
import { EASE_OUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import type { ChangeMark } from "./office-view"

export function OfficeChangeMark({ mark, style }: { mark: ChangeMark; style: CSSProperties }) {
  const { t } = useTranslation()
  const reduced = useReducedMotion()
  return (
    <motion.div data-office-change={mark.removed ? "removed" : "updated"} aria-hidden="true"
      initial={{ opacity: reduced ? 1 : 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.18, ease: EASE_OUT }}
      className={cn("pointer-events-none absolute z-10 rounded-xs border-2 ring-1 ring-inset ring-white/60",
        mark.removed ? "border-dashed border-destructive bg-destructive/10" : "border-blue-500/80 bg-blue-500/15")}
      style={style}>
      {(mark.annotation || mark.removed) && <span className={cn(
        "absolute -top-5 left-0 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-[10px] font-medium text-white shadow-xs",
        mark.removed ? "bg-destructive" : "bg-blue-600")}>
        {mark.removed && t("filePreview.officeUpdates.removed")}
        {mark.removed && mark.annotation && " · "}
        {mark.annotation && t("filePreview.officeUpdates.annotation", { index: mark.annotation })}
      </span>}
    </motion.div>
  )
}

export function OfficeNotice({ message, annotating = false, workbook = false }: {
  message: string; annotating?: boolean; workbook?: boolean
}) {
  const reduced = useReducedMotion()
  return (
    <motion.div role="status" data-office-notice initial={{ opacity: reduced ? 1 : 0 }}
      animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.18, ease: EASE_OUT }}
      className={cn("pointer-events-none absolute inset-x-2 z-20 mx-auto w-fit max-w-[calc(100%-1rem)] rounded-xl border border-border bg-popover/95 px-3 py-1.5 text-center text-xs text-popover-foreground shadow-md",
        annotating ? workbook ? "bottom-28" : "bottom-20" : workbook ? "bottom-14" : "bottom-3")}>
      {message}
    </motion.div>
  )
}
