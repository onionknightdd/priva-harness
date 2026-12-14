import type { OfficeElementBox } from "../office-assist/office-assist.types"
import type { PageView } from "./office-view"

// Locate the scrolling ancestor of a mounted page without accessing viewer internals.
function scrollHost(view: PageView) {
  let element = view.container.querySelector("canvas")?.parentElement
  while (element && element !== view.container) {
    if (["auto", "scroll"].includes(getComputedStyle(element).overflowY)) return element
    element = element.parentElement
  }
  return view.container
}

function boxTop(view: PageView, box: OfficeElementBox) {
  const canvas = view.surface.getCanvas(box.surfaceIndex)
  const units = view.surface.unitsPerCssPixel(box.surfaceIndex)
  if (!canvas || !units) return null
  return canvas.getBoundingClientRect().top + box.y / units - view.container.getBoundingClientRect().top
}

export function restorePagePosition(old: PageView, next: PageView, matches: Map<OfficeElementBox, OfficeElementBox>) {
  const from = scrollHost(old)
  const page = old.topPage()
  next.viewer.setScale(old.viewer.getScale())
  if (old.kind === "presentation" && next.kind === "presentation") {
    // Track the slide itself even when its objects move or the deck is reordered.
    const index = next.slideParts.indexOf(old.slideParts[page])
    next.surface.scrollTo(index < 0 ? Math.min(page, next.slideParts.length - 1) : index)
    const to = scrollHost(next)
    const before = old.surface.getCanvas(page)
    const after = index >= 0 && next.surface.getCanvas(index)
    to.scrollLeft = from.scrollLeft
    to.scrollTop = before && after ? to.scrollTop + after.getBoundingClientRect().top - before.getBoundingClientRect().top : from.scrollTop
    return
  }
  if (next.kind !== "document") return
  let anchor: OfficeElementBox | undefined
  let offset = Infinity
  // A paragraph above the viewport can grow or reflow onto a new page. Keep
  // the nearest surviving paragraph in place, including its intra-page offset.
  for (const [before, after] of matches) {
    if (before.surfaceIndex !== page || from.scrollTop === 0) continue
    const top = boxTop(old, before)
    if (top !== null && Math.abs(top) < Math.abs(offset)) {
      anchor = after
      offset = top
    }
  }
  next.surface.scrollTo(anchor?.surfaceIndex ?? Math.min(page, next.pageCount - 1))
  const to = scrollHost(next)
  to.scrollLeft = from.scrollLeft
  const top = anchor && boxTop(next, anchor)
  to.scrollTop = top == null ? from.scrollTop : to.scrollTop + top - offset
}
