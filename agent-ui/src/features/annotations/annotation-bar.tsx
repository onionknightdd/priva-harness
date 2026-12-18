import { useEffect, useRef, type CSSProperties, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, motion, useDragControls, useMotionValue, useReducedMotion } from "motion/react"
import { CrosshairIcon, EllipsisIcon, EyeIcon, EyeOffIcon, GripVerticalIcon, ListIcon, Trash2Icon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TooltipHint } from "@/components/ui/tooltip"
import { EASE_OUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import type { AnnotationView } from "./use-annotation-view"

export function AnnotationPin({ index, onClick, style, active }: {
  index: number; onClick?: () => void; style?: CSSProperties; active?: boolean
}) {
  const { t } = useTranslation()
  const className = cn("absolute z-10 inline-flex h-6 min-w-6 items-center justify-center rounded-full rounded-bl-sm bg-blue-500 px-1 text-xs font-semibold text-white tabular-nums shadow-sm ring-1 ring-white",
    active && "bg-blue-600 shadow-md ring-2")
  const position = { right: -10, top: -25, ...style }
  if (!onClick) return <span className={cn(className, "pointer-events-none")} style={position} aria-hidden="true">{index}</span>
  return <Button type="button" size="xs" data-annotation-pin={index} style={position}
    className={cn(className, "pointer-events-auto cursor-pointer hover:bg-blue-600")}
    aria-label={t("annotations.edit", { index })} onClick={onClick}>{index}</Button>
}

type Item = { id: string; index: number; label: string; question: string; finish?: () => void }

export function AnnotationBar({ items, view, onClear, onEdit, onRemove, onClose, onAdd, busy, readOnly, error, className }: {
  className?: string
  items: Item[]
  view: AnnotationView
  onClear: () => void
  onEdit: (id: string, question: string) => void
  onRemove: (id: string) => void
  onClose: () => void
  onAdd: () => void
  readOnly?: boolean
  busy?: boolean
  error?: string | null
}) {
  const { t } = useTranslation()
  const reduce = useReducedMotion()
  const bounds = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const controls = useDragControls()
  const x = useMotionValue(0), y = useMotionValue(0)
  const { expanded, setExpanded, focus, hidden, locate } = view
  const total = items.length
  useEffect(() => {
    if (!expanded) return
    x.set(0)
    y.set(0)
    if (focus?.edit) {
      const input = Array.from(bar.current?.querySelectorAll<HTMLInputElement>("[data-comment-id]") ?? [])
        .find(el => el.dataset.commentId === focus.id)
      input?.focus({ preventScroll: true })
      input?.scrollIntoView({ block: "nearest" })
    }
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !bar.current?.contains(event.target)) setExpanded(false)
    }
    document.addEventListener("pointerdown", outside, true)
    return () => document.removeEventListener("pointerdown", outside, true)
  }, [expanded, focus, x, y, setExpanded])
  const jump = () => {
    const current = items.findIndex(item => item.id === focus?.id)
    if (total) locate(items[(current + 1) % total].id)
  }
  const icon = (label: string, glyph: ReactNode, action: () => void, disabled = false, className?: string) => (
    <TooltipHint content={label}>
      <Button type="button" size="icon-sm" variant="ghost" aria-label={label} disabled={disabled}
        className={cn("size-8 rounded-lg text-inherit hover:bg-white/12 hover:text-white focus-visible:ring-white/70", className)}
        onClick={action}>{glyph}</Button>
    </TooltipHint>
  )
  const duration = reduce ? 0 : 0.15
  return <div ref={bounds} className={cn("pointer-events-none absolute inset-x-2 top-3 bottom-3 z-30 flex items-end justify-center [container-type:size] @container/notes", className)}>
    <motion.div ref={bar} data-annotation-bar
      className="pointer-events-auto relative flex max-w-full items-center gap-0.5 rounded-2xl bg-neutral-800 p-1.5 text-neutral-50 shadow-lg ring-1 ring-white/10"
      initial={{ opacity: 0, y: reduce ? 0 : 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration, ease: EASE_OUT }}
      drag dragListener={false} dragControls={controls} dragMomentum={false} dragElastic={0} dragConstraints={bounds} style={{ x, y }}
      onKeyDown={event => {
        if (!event.nativeEvent.isComposing && event.key === "Escape" && expanded) {
          event.stopPropagation()
          setExpanded(false)
        }
      }}>
      <span aria-hidden="true" data-annotation-handle className="hidden h-8 w-5 touch-none cursor-grab items-center justify-center text-white/65 active:cursor-grabbing @min-[400px]/notes:flex"
        onPointerDown={event => { setExpanded(false); controls.start(event) }}><GripVerticalIcon className="size-4" /></span>
      <Button type="button" size="sm" variant="ghost" aria-expanded={expanded}
        aria-label={t("annotations.count", { count: total })}
        className="h-8 gap-1 rounded-lg px-1.5 text-xs font-medium text-inherit hover:bg-white/12 hover:text-white @min-[400px]/notes:pr-3 @min-[400px]/notes:text-sm"
        onClick={() => setExpanded(!expanded)}>
        <span className="hidden @min-[400px]/notes:inline">{t("annotations.active")}</span>
        <span className="hidden @min-[276px]/notes:inline @min-[400px]/notes:hidden">{t("annotations.short")}</span>
        <span className="hidden @min-[276px]/notes:inline" aria-hidden="true">·</span>
        <span aria-live="polite" data-annotation-count className="tabular-nums">{total}</span>
      </Button>
      {icon(t("annotations.next"), <CrosshairIcon />, jump, !total, "hidden @min-[314px]/notes:flex")}
      {icon(t(hidden ? "annotations.show" : "annotations.hide"), hidden ? <EyeIcon /> : <EyeOffIcon />, () => view.setHidden(!hidden), !total)}
      {icon(t("annotations.list"), <><ListIcon className="hidden @min-[400px]/notes:block" /><EllipsisIcon className="@min-[400px]/notes:hidden" /></>, () => setExpanded(!expanded), false, expanded ? "bg-white/15" : "")}
      <div className="hidden @min-[400px]/notes:block">
        <Button data-annotation-clear type="button" size="icon-sm" variant="ghost" aria-label={t("annotations.clear")}
          disabled={!total || busy} className="rounded-lg hover:bg-white/12 hover:text-white" onClick={onClear}><Trash2Icon /></Button>
      </div>
      <Button type="button" data-annotation-add size="sm" disabled={busy || readOnly || !total || items.some(item => item.finish)} onClick={onAdd}
        className="mx-0.5 h-8 rounded-xl bg-blue-600 px-2 text-xs text-white hover:bg-blue-500 @min-[400px]/notes:px-3">
        {t("annotations.add")}
      </Button>
      {icon(t("annotations.close"), <XIcon />, onClose, busy)}
      <AnimatePresence>
        {expanded && <motion.div initial={{ opacity: 0, y: reduce ? 0 : 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration, ease: EASE_OUT }} data-annotation-list
          className="absolute inset-x-0 bottom-full mb-2 max-h-[min(22rem,calc(100cqh-3.5rem))] overflow-y-auto overscroll-contain rounded-2xl border bg-popover p-2 text-popover-foreground shadow-lg">
          {error && <p role="alert" className="px-1 py-2 text-xs text-destructive">{error}</p>}
          <div className="flex items-center justify-between px-1 text-xs font-medium">
            {t("annotations.list")}
            <Button type="button" size="xs" variant="ghost" disabled={!total || busy} onClick={onClear}>
              <Trash2Icon />{t("annotations.clear")}
            </Button>
          </div>
          {!total && <p className="px-1 py-2 text-xs text-muted-foreground">{t("annotations.empty")}</p>}
          {items.map(item => <div key={item.id} className="mt-1 border-t px-1 py-1.5">
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="xs" className="min-w-0 flex-1 justify-start px-1" onClick={() => locate(item.id)}>
                <span className="text-blue-500 tabular-nums">{item.index}</span>
                <span className="truncate">{item.label}</span>
              </Button>
              <Button type="button" variant="ghost" size="icon-xs" disabled={busy}
                aria-label={t("annotations.remove", { index: item.index })} onClick={() => onRemove(item.id)}><Trash2Icon /></Button>
            </div>
            <div className="flex items-center gap-1">
            <Input readOnly={readOnly} onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) item.finish?.() }} data-comment-id={item.id} disabled={busy} aria-label={t("annotations.edit", { index: item.index })}
              placeholder={t("annotations.placeholder")} value={item.question}
              className="mt-1 h-8 text-sm" onChange={event => onEdit(item.id, event.currentTarget.value)} />
            {item.finish && <Button type="button" size="xs" onClick={item.finish}>{t("annotations.save")}</Button>}
            </div>
          </div>)}
        </motion.div>}
      </AnimatePresence>
      {error && !expanded && <p role="alert" className="absolute inset-x-0 bottom-full mb-2 rounded-xl border bg-popover p-2 text-xs text-destructive shadow-md">{error}</p>}
    </motion.div>
  </div>
}
