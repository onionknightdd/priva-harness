import * as React from "react"
import { animate } from "motion/react"
import { usePanelRef } from "react-resizable-panels"

import { EASE_IN_OUT, SPRING_LAYOUT } from "@/lib/ease"
import {
  FILE_TREE_OVERFLOW_THRESHOLD_PX,
  fileTreeTargetPanelWidth,
} from "./file-tree-content-width"

export const TREE_MIN_WIDTH = 240
export const PREVIEW_MIN_WIDTH = 360
// Include the panel separator and the two edges of the file browser.
export const FILE_SPLIT_MIN_WIDTH = TREE_MIN_WIDTH + PREVIEW_MIN_WIDTH + 3

export function useTreePanelVisibility(narrow: boolean, initiallyVisible = true) {
  const treePanelRef = usePanelRef()
  const treePaneContentRef = React.useRef<HTMLDivElement>(null)
  const lastWidth = React.useRef<number | null>(null)
  const manualWidth = React.useRef(false)
  const animation = React.useRef<{ stop: () => void } | null>(null)
  const [treeVisible, setTreeVisible] = React.useState(initiallyVisible)
  const [instant, setInstant] = React.useState(false)
  const [transitioning, setTransitioning] = React.useState(false)

  const stop = React.useCallback(() => {
    animation.current?.stop()
    animation.current = null
  }, [])

  const setVisibility = (visible: boolean, keyboard: boolean) => {
    if (visible === treeVisible) return
    stop()
    const immediate = keyboard || window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (!narrow && !transitioning && treeVisible) {
      lastWidth.current = treePanelRef.current?.getSize().inPixels ?? null
    }
    setInstant(immediate)
    setTreeVisible(visible)
    setTransitioning(!narrow)
  }

  React.useLayoutEffect(() => {
    if (!transitioning) return
    const panel = treePanelRef.current
    const content = treePaneContentRef.current
    if (!panel || !content || narrow) {
      setTransitioning(false)
      return
    }

    // Wait for the group to release its minimum width. Clip the tree at its
    // reading width while the real separator and preview move together.
    const frame = requestAnimationFrame(() => {
      const width = content.closest("[data-slot=resizable-panel-group]")!.clientWidth - 1
      const start = panel.getSize().inPixels
      const target = treeVisible
        ? Math.max(TREE_MIN_WIDTH, Math.min(lastWidth.current ?? width * 0.3, width - PREVIEW_MIN_WIDTH))
        : 0
      if (instant || start === target || width <= 0) {
        panel.resize(target)
        setTransitioning(false)
        return
      }
      content.style.flex = "0 0 " + Math.max(start, target, lastWidth.current ?? 0) + "px"
      animation.current = animate(start, target, {
        duration: 0.24,
        ease: EASE_IN_OUT,
        onUpdate: (size) => panel.resize(size),
        onComplete: () => setTransitioning(false),
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      stop()
      content.style.removeProperty("flex")
    }
  }, [instant, narrow, stop, transitioning, treePanelRef, treeVisible])

  React.useLayoutEffect(() => stop, [narrow, stop, treeVisible])

  const markUserResize = () => {
    manualWidth.current = true
    stop()
  }

  const fitTreeToNameOverflow = React.useCallback((overflow: number) => {
    const panel = treePanelRef.current
    if (!panel || manualWidth.current || overflow < FILE_TREE_OVERFLOW_THRESHOLD_PX) return
    const { inPixels, asPercentage } = panel.getSize()
    if (!inPixels || !asPercentage) return
    const width = inPixels * 100 / asPercentage
    const target = fileTreeTargetPanelWidth({
      currentWidth: inPixels,
      overflow,
      maxWidth: Math.min(width * 0.45, width - PREVIEW_MIN_WIDTH),
    })
    if (target - inPixels < FILE_TREE_OVERFLOW_THRESHOLD_PX) return
    stop()
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.activeElement?.matches(":focus-visible")) {
      panel.resize(target)
      return
    }
    animation.current = animate(inPixels, target, {
      ...SPRING_LAYOUT,
      onUpdate: (value) => panel.resize(Math.round(value)),
      onComplete: () => { animation.current = null },
    })
  }, [stop, treePanelRef])

  return {
    treeVisible, setVisibility, instant, transitioning, treePanelRef, treePaneContentRef,
    markUserResize,
    fitTreeToNameOverflow: narrow || !treeVisible || transitioning ? undefined : fitTreeToNameOverflow,
  }
}
