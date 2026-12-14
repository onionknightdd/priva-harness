import { memo } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { TabsTrigger } from "@/components/motion/tabs"
import { EASE_OUT } from "@/lib/ease"
import { OfficeChangeMark } from "../../office-preview/office-feedback"
import type { SheetChanges } from "../../office-preview/office-view"

const SheetTrigger = motion.create(TabsTrigger)
const tabClass = "h-8 min-h-0 px-2 py-0 text-xs font-normal"

export const XlsxSheetTabs = memo(function XlsxSheetTabs({ names, changes, start, count }: {
  names: string[]; changes?: SheetChanges; start: number; count: number
}) {
  const reduced = useReducedMotion()
  // Removed names keep their old slots only for the highlight. Live tabs always
  // point at the new workbook, even while those labels are fading out.
  const tabs: { name: string; index?: number }[] = names.map((name, index) => ({ name, index }))
  for (const { name, index } of changes?.removed ?? []) tabs.splice(index, 0, { name })
  let order = start
  return (
    <AnimatePresence>
      {tabs.map(({ name, index }) => {
        const removed = index === undefined
        const highlight = (removed || changes?.added.has(name)) && (
          <OfficeChangeMark mark={{ removed }} showLabel={false} style={{ inset: "2px 0", zIndex: -1 }} order={order++} count={count} />
        )
        if (removed) return (
          <motion.span key={name} aria-hidden="true" initial={false} exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.18, ease: EASE_OUT }}
            className={`${tabClass} pointer-events-none relative isolate inline-flex shrink-0 select-none items-center whitespace-nowrap text-destructive line-through`}>
            {name}{highlight}
          </motion.span>
        )
        return (
          <SheetTrigger key={name} value={String(index)} className={tabClass} layout={reduced ? false : "position"}>
            {name}<AnimatePresence>{highlight}</AnimatePresence>
          </SheetTrigger>
        )
      })}
    </AnimatePresence>
  )
})
