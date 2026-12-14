import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { defaultRangeExtractor, observeElementOffset, observeElementRect, useVirtualizer } from "@tanstack/react-virtual"

type GitListProps<Item> = {
  items: readonly Item[]
  itemKey: (item: Item) => string
  height: number | ((item: Item) => number)
  className: string
  active?: boolean
  busy?: boolean
  footer?: ReactNode
  children: (item: Item, index: number) => ReactNode
}

export function GitList<Item>({ items, itemKey, height, className, active = true, busy, footer, children }: GitListProps<Item>) {
  const scroll = useRef<HTMLDivElement>(null)
  const offset = useRef(0)
  const [focused, setFocused] = useState<number | null>(null)
  const virtual = items.length > 32
  const rowKey = useCallback((index: number) => itemKey(items[index]), [items, itemKey])
  const list = useVirtualizer({
    count: items.length,
    enabled: virtual,
    getScrollElement: () => scroll.current,
    estimateSize: (index) => typeof height === "number" ? height : height(items[index]),
    getItemKey: rowKey,
    observeElementRect: (instance, update) => observeElementRect(instance, (rect) => {
      if (rect.height) update(rect)
    }),
    observeElementOffset: (instance, update) => observeElementOffset(instance, (value, scrolling) => {
      if (instance.scrollElement?.clientHeight) update(value, scrolling)
    }),
    overscan: 6,
    rangeExtractor: (range) => {
      const visible = defaultRangeExtractor(range)
      if (focused !== null && focused < items.length && !visible.includes(focused)) {
        if (focused < visible[0]) visible.unshift(focused)
        else visible.push(focused)
      }
      return visible
    },
  })

  useLayoutEffect(() => {
    if (active && scroll.current) scroll.current.scrollTop = offset.current
  }, [active])

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-git-row]")
    if (!row || event.altKey || event.ctrlKey || event.metaKey) return
    const index = Number(row.dataset.gitRow)
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : null
    if (next === null || next < 0 || next >= items.length) return
    event.preventDefault()
    if (virtual) list.scrollToIndex(next, { align: "auto" })
    const target = () => scroll.current?.querySelector<HTMLButtonElement>(`[data-git-row="${next}"] button:enabled`)
    const button = target()
    if (button) button.focus()
    else window.requestAnimationFrame(() => target()?.focus())
  }

  return <div ref={scroll} className={className} data-git-count={items.length} aria-busy={busy}
    onScroll={(event) => { if (active && event.currentTarget.clientHeight) offset.current = event.currentTarget.scrollTop }}
    onKeyDown={moveFocus} onFocus={(event) => {
      const row = event.target.closest<HTMLElement>("[data-git-row]")
      if (row) setFocused(Number(row.dataset.gitRow))
    }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null) }}>
    {virtual ? <div className="relative" style={{ height: list.getTotalSize() }}>
      {active && list.getVirtualItems().map(({ index, key, start }) =>
        <div key={key} data-git-row={index} className="absolute inset-x-0" style={{ top: start }}>{children(items[index], index)}</div>)}
    </div> : active && items.map((item, index) => <div key={itemKey(item)} data-git-row={index}>{children(item, index)}</div>)}
    {active && footer}
  </div>
}
