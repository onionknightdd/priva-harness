"use client"
// beui.dev/components/blocks/expandable-tabs
// Fill layout: the panel uses remaining height so Workspace content can scroll.
// The tab bar sits on top. The active tab stays selected.

import {
  motion,
  useReducedMotion,
} from "motion/react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { PageTransition } from "@/components/animate-ui/primitives/animate-ui/page-transition"
import { cn } from "@/lib/utils"

export type ExpandableTabsItem = {
  id: string
  /** String label — shown inside the active tab and used as the button's accessible name. */
  label: string
  icon: ReactNode
  badge?: ReactNode
  /** Panel shown below the bar when this tab is active. */
  content: ReactNode
  /** Mount on first selection and retain state while another panel is active. */
  keepMounted?: boolean
  disabled?: boolean
}

export type ExpandableTabsClassNames = {
  root?: string
  panel?: string
  bar?: string
  tab?: string
  activeTab?: string
  icon?: string
  label?: string
}

export interface ExpandableTabsProps {
  items: ExpandableTabsItem[]
  value?: string | null
  defaultValue?: string | null
  onReselect?: (id: string) => void
  onValueChange?: (id: string | null) => void
  onMinimumWidthChange?: (width: number) => void
  ariaLabel?: string
  className?: string
  classNames?: ExpandableTabsClassNames
}

const TAB_CHANGE_SPRING = {
  type: "spring",
  duration: 0.46,
  bounce: 0.04,
} as const
const LABEL_GAP = 4

const tabButtonClassName =
  "ring-inset flex h-full w-full min-w-0 items-center justify-start overflow-hidden rounded-full border-0 bg-transparent px-2 text-sm font-medium shadow-none outline-none transition-[color,background-color] select-none enabled:hover:text-foreground disabled:opacity-50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"

function sameWidths(a: Record<string, number>, b: Record<string, number>) {
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)

  if (aKeys.length !== bKeys.length) {
    return false
  }

  return aKeys.every((key) => a[key] === b[key])
}

function useLabelWidths(items: ExpandableTabsItem[]) {
  const refs = useRef<Record<string, HTMLSpanElement | null>>({})
  const [widths, setWidths] = useState<Record<string, number>>({})

  const setLabelMeasureRef = useCallback(
    (id: string) => (node: HTMLSpanElement | null) => {
      refs.current[id] = node
    },
    []
  )

  const measure = useCallback(() => {
    const next: Record<string, number> = {}

    for (const item of items) {
      const node = refs.current[item.id]

      if (node) {
        next[item.id] = Math.ceil(node.offsetWidth)
      }
    }

    setWidths((current) => (sameWidths(current, next) ? current : next))
  }, [items])

  useLayoutEffect(() => {
    measure()
  }, [measure])

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") {
      return
    }

    const observer = new ResizeObserver(measure)

    for (const item of items) {
      const node = refs.current[item.id]

      if (node) {
        observer.observe(node)
      }
    }

    return () => observer.disconnect()
  }, [items, measure])

  return { setLabelMeasureRef, widths }
}

export function ExpandableTabs({
  items,
  value,
  defaultValue = null,
  onReselect,
  onValueChange,
  onMinimumWidthChange,
  ariaLabel = "Navigation tabs",
  className,
  classNames,
}: ExpandableTabsProps) {
  const reduce = Boolean(useReducedMotion())
  const { setLabelMeasureRef, widths: labelWidths } = useLabelWidths(items)
  const tabBarRef = useRef<HTMLDivElement>(null)

  const controlled = value !== undefined
  const [internal, setInternal] = useState(defaultValue)
  const activeId = controlled ? value : internal
  const active = items.find((item) => item.id === activeId) ?? null
  const visualActiveId = active?.id ?? null
  const [visited, setVisited] = useState<Set<string>>(() => new Set(activeId ? [activeId] : []))
  const [keyboard, setKeyboard] = useState(false)
  useEffect(() => {
    if (!activeId) return
    setVisited((current) => current.has(activeId) ? current : new Set([...current, activeId]))
  }, [activeId])

  const setActive = useCallback(
    (next: string | null) => {
      if (!controlled) {
        setInternal(next)
      }
      onValueChange?.(next)
    },
    [controlled, onValueChange]
  )

  const activeLabelWidth = visualActiveId ? labelWidths[visualActiveId] : 0
  useLayoutEffect(() => {
    const tabBar = tabBarRef.current
    if (!tabBar || !onMinimumWidthChange || activeLabelWidth === undefined) return

    // The label spring resizes its parent on every frame. Measure the final
    // width from the fixed parts instead of restarting the sidebar transition
    // and reflowing the chat at each step of that spring.
    const tabs = Array.from(tabBar.querySelectorAll<HTMLElement>('[role="tab"]'))
    const padding = (style: CSSStyleDeclaration) =>
      parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd)
    let previous: number | undefined
    const measure = () => {
      const styles = getComputedStyle(tabBar)
      let width = padding(styles) + (parseFloat(styles.columnGap) || 0) * Math.max(0, tabs.length - 1)
      for (const tab of tabs) {
        const minWidth = parseFloat(getComputedStyle(tab.parentElement!).minWidth) || 0
        const icon = tab.querySelector<HTMLElement>("[data-tab-icon]")
        const badge = tab.querySelector<HTMLElement>("[data-tab-badge]")
        const label = tab.ariaSelected === "true" && activeLabelWidth ? activeLabelWidth + LABEL_GAP : 0
        width += Math.max(minWidth, padding(getComputedStyle(tab)) + (icon?.offsetWidth ?? 0) + label + (badge?.offsetWidth ?? 0))
      }
      const next = Math.ceil(width)
      if (previous !== next) onMinimumWidthChange(next)
      previous = next
    }

    measure()
    const observer = new ResizeObserver(measure)
    tabBar.querySelectorAll("[data-tab-icon], [data-tab-badge]").forEach(node => observer.observe(node))
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [items, visualActiveId, activeLabelWidth, onMinimumWidthChange])

  if (!items.length) {
    return null
  }

  return (
    <>
      <div
        onPointerDownCapture={() => setKeyboard(false)}
        onKeyDownCapture={() => setKeyboard(true)}
        className={cn(
          "relative flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[26px] bg-workspace-panel",
          className,
          classNames?.root
        )}
      >
        <div
          ref={tabBarRef}
          role="tablist"
          aria-label={ariaLabel}
          aria-orientation="horizontal"
          className={cn(
            "relative z-20 flex h-8 w-full shrink-0 items-center gap-1 px-1.5 pr-24",
            classNames?.bar
          )}
        >
          {items.map((item) => {
            const isActive = item.id === visualActiveId
            const labelWidth = labelWidths[item.id] ?? 0
            const measured = labelWidth > 0
            const targetLabelWidth = isActive && measured ? labelWidth : 0
            const targetLabelGap = isActive && measured ? LABEL_GAP : 0

            return (
              <div
                key={item.id}
                className={cn(
                  "relative flex h-8 min-w-8 shrink-0 rounded-full",
                  isActive
                    ? "bg-workspace-tab-active text-foreground"
                    : "text-muted-foreground"
                )}
              >
                <Tooltip disabled={isActive}>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-label={item.label}
                        disabled={item.disabled}
                        onClick={() => {
                          if (isActive && !item.disabled) onReselect?.(item.id)
                          if (!item.disabled && !isActive) {
                            setActive(item.id)
                          }
                        }}
                        className={cn(
                          tabButtonClassName,
                          classNames?.tab,
                          isActive && classNames?.activeTab
                        )}
                      />
                    }
                  >
                    <span
                      data-tab-icon=""
                      className={cn(
                        "grid size-3.5 shrink-0 place-items-center [&_svg]:size-3.5",
                        classNames?.icon
                      )}
                    >
                      {item.icon}
                    </span>
                    <motion.span
                      aria-hidden
                      initial={false}
                      animate={{
                        width: targetLabelWidth,
                        opacity: targetLabelWidth > 0 ? 1 : 0,
                        marginLeft: targetLabelGap,
                      }}
                      transition={reduce ? { duration: 0 } : TAB_CHANGE_SPRING}
                      className={cn(
                        "block overflow-hidden text-sm font-medium whitespace-nowrap",
                        classNames?.label
                      )}
                    >
                      {item.label}
                    </motion.span>
                    {item.badge && (
                      <span data-tab-badge="" className="inline-flex shrink-0 self-start">
                        {item.badge}
                      </span>
                    )}
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    {item.label}
                  </TooltipContent>
                </Tooltip>
              </div>
            )
          })}
        </div>

        <div
          className={cn(
            "relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden px-1.5 pt-2 pb-0",
            classNames?.panel
          )}
        >
          <PageTransition
            pageKey={visualActiveId}
            disabled={keyboard}
            reducedMotion={reduce}
            className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[18px]"
          >
            {(displayedId) => items
              .filter((item) => item.id === displayedId || (item.keepMounted && visited.has(item.id)))
              .map((item) => {
                const selected = item.id === displayedId
                return (
                  <div
                    key={item.id}
                    aria-hidden={!selected}
                    inert={!selected}
                    className="min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[18px]"
                    style={{ display: selected ? "flex" : "none" }}
                  >
                    {item.content}
                  </div>
                )
              })}
          </PageTransition>
        </div>
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-0 left-0 -z-10 flex opacity-0"
      >
        {items.map((item) => (
          <span
            className={cn(
              "text-sm leading-none font-medium whitespace-nowrap",
              classNames?.label
            )}
            key={item.id}
            ref={setLabelMeasureRef(item.id)}
          >
            {item.label}
          </span>
        ))}
      </div>
    </>
  )
}
