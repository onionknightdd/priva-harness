import { useLayoutEffect, useRef, useState } from "react"

import { useMotionPreference } from "@/hooks/use-motion-preference"
import { EASE_IN_OUT } from "@/lib/ease"

const timing = { duration: 240, easing: `cubic-bezier(${EASE_IN_OUT.join(",")})` }

function resizeContent(element: HTMLElement, from: string) {
  return element.animate([
    { flex: `0 0 ${from}` },
    { flex: "0 0 100%" },
  ], timing)
}

function animatePaneChange(group: HTMLElement, narrow: boolean) {
  const tree = group.querySelector<HTMLElement>("[data-file-tree-pane]")
  const preview = group.querySelector<HTMLElement>(".file-preview-viewport")
  const shadow = group.querySelector<HTMLElement>("[data-file-tree-shadow]")
  if (!tree || !preview || !shadow || !group.clientWidth) return []

  const width = tree.getBoundingClientRect().width
  const inset = preview.getBoundingClientRect().left - group.getBoundingClientRect().left
  const opacity = getComputedStyle(shadow).opacity

  // Resize the contents independently of the splitter. The starting inset is
  // relative to the group, the destination to the panel, even during a drag.
  return [
    resizeContent(tree, `${width}px`),
    resizeContent(preview, `calc(100cqw - ${inset}px)`),
    shadow.animate([{ opacity }, { opacity: narrow ? 1 : 0 }], timing),
  ]
}

export function useFilePaneTransition(narrow: boolean, enabled: boolean) {
  const groupRef = useRef<HTMLDivElement>(null)
  const reduce = useMotionPreference()
  const [overlay, setOverlay] = useState(narrow)
  const wasEnabled = useRef(false)
  const running = useRef<Animation[]>([])

  useLayoutEffect(() => {
    // Only animate between two visible layouts, never on the first measurement.
    const animate = enabled && wasEnabled.current && !reduce
    wasEnabled.current = enabled
    if (animate && overlay === narrow) return

    // Sample the current frame before cancelling an interrupted transition
    // and committing the new panel constraints, all before the next paint.
    const previous = running.current
    const group = groupRef.current
    running.current = animate && group ? animatePaneChange(group, narrow) : []
    previous.forEach(animation => animation.cancel())
    if (overlay !== narrow) setOverlay(narrow)
  }, [narrow, overlay, enabled, reduce])

  useLayoutEffect(() => () => {
    running.current.forEach(animation => animation.cancel())
  }, [])

  return { groupRef, overlay }
}
