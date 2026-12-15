import { Minus, Plus } from "lucide-react"
import { motion, useTransform } from "motion/react"
import { useLayoutEffect, useRef, useState, type TouchEvent } from "react"
import { useTranslation } from "react-i18next"

import { useLightbox } from "@/components/interior/lightbox"
import { Button } from "@/components/ui/button"
import { TooltipHint } from "@/components/ui/tooltip"
import type { Diagram } from "./mermaid-render"

export function MermaidZoom({ diagram, title }: { diagram: Diagram; title: string }) {
  const { t } = useTranslation()
  const [fit, setFit] = useState(1)
  const { frameRef, contentRef, bind, scale, x, y, zoomAt, reset } = useLightbox({ maxScale: 4 / fit })
  const percent = useTransform(scale, value => Math.round(value * fit * 100) + "%")
  const pinch = useRef<number | null>(null)

  useLayoutEffect(() => {
    const frame = frameRef.current!
    const observer = new ResizeObserver(() => {
      if (!frame.clientWidth || !frame.clientHeight) return
      setFit(Math.min(1, frame.clientWidth / diagram.width, frame.clientHeight / diagram.height))
    })
    observer.observe(frame)
    return () => observer.disconnect()
  }, [frameRef, diagram])

  useLayoutEffect(() => {
    // Start at reading size, with the beginning of a wide chart in view.
    const frame = frameRef.current!
    const rect = frame.getBoundingClientRect()
    scale.set(1)
    x.set(0)
    y.set(0)
    // Dialog entrance scales the frame visually. Use its layout dimensions
    // here so the leading edge remains aligned after the entrance finishes.
    zoomAt(1 / fit, rect.left + (rect.width - frame.clientWidth) / 2, rect.top + (rect.height - frame.clientHeight) / 2, false)
  }, [fit, frameRef, scale, x, y, zoomAt])

  function zoom(value: number, animate: boolean) {
    const rect = frameRef.current!.getBoundingClientRect()
    zoomAt(value, rect.left + rect.width / 2, rect.top + rect.height / 2, animate)
  }

  function onPinch(event: TouchEvent) {
    const a = event.touches[0]
    const b = event.touches[1]
    if (!a || !b) { pinch.current = null; return }
    const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    if (pinch.current) zoomAt(distance / pinch.current, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, false)
    else pinch.current = distance / scale.get()
  }

  return <>
    <div {...bind} ref={frameRef} tabIndex={0} aria-label={title} role="group"
      onTouchStart={onPinch} onTouchMove={onPinch} onTouchEnd={onPinch} onTouchCancel={onPinch}
      onPointerMove={event => { if (!pinch.current) bind.onPointerMove(event) }}
      onKeyDown={event => { if (event.key !== "Escape") bind.onKeyDown(event) }}
      className="flex min-h-0 flex-1 cursor-grab touch-none items-center justify-center overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing">
      <motion.img ref={contentRef} src={diagram.src} alt={title} draggable={false}
        className="max-w-none shrink-0" style={{ x, y, scale, width: diagram.width * fit, height: diagram.height * fit }} />
    </div>
    <div className="flex shrink-0 items-center justify-center gap-1 border-t p-2">
      <Button variant="ghost" size="sm" onClick={reset}>{t("richReply.fit")}</Button>
      <Button variant="ghost" size="icon-sm" className="pointer-coarse:size-10" aria-label={t("richReply.zoomOut")}
        onClick={e => zoom(scale.get() / 1.25, e.detail !== 0)}><Minus /></Button>
      <TooltipHint content={t("richReply.actual")}>
        <Button variant="ghost" size="sm" aria-label={t("richReply.actual")} className="min-w-14 tabular-nums"
          onClick={e => zoom(1 / fit, e.detail !== 0)}><motion.span>{percent}</motion.span></Button>
      </TooltipHint>
      <Button variant="ghost" size="icon-sm" className="pointer-coarse:size-10" aria-label={t("richReply.zoomIn")}
        onClick={e => zoom(scale.get() * 1.25, e.detail !== 0)}><Plus /></Button>
    </div>
  </>
}
