export type SelectionActionsRect = { left: number; top: number; bottom: number; width: number }

export function selectionActionsPosition(rect: SelectionActionsRect,
  menu: { width: number; height: number }, viewport: { width: number; height: number }) {
  const padding = 8
  const left = Math.max(padding, Math.min(rect.left + rect.width / 2 - menu.width / 2, viewport.width - menu.width - padding))
  const below = rect.bottom + padding
  const placeAbove = below + menu.height > viewport.height - padding
  const above = rect.top - menu.height - padding
  if (placeAbove && above < padding) {
    // Long, narrow selections can span the viewport. Keep the toolbar beside
    // the selected lines if neither vertical edge has enough room.
    const right = rect.left + rect.width + padding
    const leftEdge = rect.left - menu.width - padding
    const top = Math.max(padding, Math.min(rect.top, viewport.height - menu.height - padding))
    if (right + menu.width <= viewport.width - padding) return { left: right, top, placeAbove: false }
    if (leftEdge >= padding) return { left: leftEdge, top, placeAbove: false }
  }
  const top = Math.max(padding, Math.min(placeAbove ? above : below, viewport.height - menu.height - padding))
  return { left, top, placeAbove }
}
