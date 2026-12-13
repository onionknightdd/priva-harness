import { useCallback, useState } from "react"

type PinTarget = { left: number; top: number; width: number }

// Project in the viewer's own coordinate system. A wide or partially scrolled
// element can extend past its clipping boundary. Only the marker moves inward.
export function createPinLayout(viewport?: PinTarget) {
  const occupied = new Map<string, number>()
  return (box: PinTarget) => {
    const rightEdge = box.left + box.width
    const right = viewport ? Math.max(-10, rightEdge - viewport.left - viewport.width + 2) : -10
    const top = viewport ? Math.max(-25, viewport.top - box.top + 2) : -25
    const key = Math.round(rightEdge - right) + ":" + Math.round(box.top + top)
    const offset = occupied.get(key) ?? 0
    occupied.set(key, offset + 26)
    return { top, right: right + offset }
  }
}

export function useAnnotationView() {
  const [hidden, setHidden] = useState(false)
  const [focus, setFocus] = useState<{ id: string; edit: boolean } | null>(null)
  const [expanded, setExpanded] = useState(false)
  const locate = useCallback((id: string, edit = false) => {
    setHidden(false)
    setFocus({ id, edit })
    setExpanded(edit)
  }, [])
  const reset = useCallback(() => {
    setHidden(false)
    setExpanded(false)
    setFocus(null)
  }, [])
  return { hidden, setHidden, focus, locate, expanded, setExpanded, reset }
}

export type AnnotationView = ReturnType<typeof useAnnotationView>
