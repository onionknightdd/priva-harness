import { useCallback, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { Slider } from "@base-ui/react/slider"
import { MinusIcon, PlusIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TooltipHint } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { ModelNavigation } from "./model-navigation"

export function ModelZoom({ controls, className }: { controls: ModelNavigation; className?: string }) {
  const { t } = useTranslation()
  const subscribe = useCallback((notify: () => void) => {
    controls.addEventListener("change", notify)
    return () => controls.removeEventListener("change", notify)
  }, [controls])
  const scale = useSyncExternalStore(subscribe, controls.getScale)
  const percent = scale < 0.1 ? (scale * 100).toFixed(1) + "%" : Math.round(scale * 100) + "%"
  const reset = t("modelPreview.zoomReset")
  // Equal travel either side of 100% gives reciprocal magnifications.
  const value = Math.min(400, Math.max(-400, Math.log2(scale) * 100))
  return <div data-model-zoom="" role="group" aria-label={t("modelPreview.zoom")}
    className={cn("flex w-50 max-w-full items-center gap-1 rounded-xl border bg-background/95 p-1 shadow-sm backdrop-blur-sm", className)}>
    <Button variant="ghost" size="icon-sm" className="size-7 pointer-coarse:size-9"
      aria-label={t("modelPreview.zoomOut")} onClick={() => controls.zoomBy(0.8)}><MinusIcon /></Button>
    <Slider.Root min={-400} max={400} step={1} value={value} className="min-w-0 flex-1"
      onValueChange={next => controls.zoomTo(2 ** (next / 100))}>
      <Slider.Control className="flex h-7 touch-none items-center select-none pointer-coarse:h-9">
        <Slider.Track className="relative h-1 w-full rounded-full bg-muted-foreground/20">
          <Slider.Indicator className="rounded-full bg-primary" />
          <Slider.Thumb aria-label={t("modelPreview.zoom")} aria-valuetext={percent}
            className="size-3.5 rounded-full border border-primary bg-background shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
    <Button variant="ghost" size="icon-sm" className="size-7 pointer-coarse:size-9"
      aria-label={t("modelPreview.zoomIn")} onClick={() => controls.zoomBy(1.25)}><PlusIcon /></Button>
    <span className="h-4 w-px bg-border" />
    <TooltipHint content={reset}>
      <Button variant="ghost" size="xs" className="h-7 min-w-12 px-1 tabular-nums pointer-coarse:h-9"
        aria-label={reset} onClick={() => controls.zoomTo(1)}>{percent}</Button>
    </TooltipHint>
  </div>
}
