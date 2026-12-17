import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type CSSProperties,
  type RefObject,
} from "react"
import { useTranslation } from "react-i18next"

import { PreviewRail, type PreviewRailItem } from "@/components/motion/preview-rail"

import { AGENT_CHAT_HEADER_HEIGHT } from "../agent-chat-layout"
import {
  USER_MESSAGE_RAIL_BOTTOM_CLEARANCE,
  USER_MESSAGE_RAIL_ITEM_MAX,
  USER_MESSAGE_RAIL_ITEM_MIN,
  activeUserMessageTurnId,
  userMessageRailItemSize,
  userMessageRailReply,
  userMessageRailVisible,
  type UserMessageRailEntry,
} from "../user-message-rail"

export function UserMessageRail({
  entries,
  onJump,
  scrollRootRef,
}: {
  entries: readonly UserMessageRailEntry[]
  onJump: (entry: UserMessageRailEntry) => void
  scrollRootRef: RefObject<HTMLElement | null>
}) {
  const { t } = useTranslation()
  const emptyLabel = t("agentMessage.userMessageRailEmpty")
  const [activeId, setActiveId] = useState("")
  const [itemSize, setItemSize] = useState(USER_MESSAGE_RAIL_ITEM_MAX)
  const show = userMessageRailVisible(entries.length)
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])
  const resolvedActiveId = byId.has(activeId) ? activeId : (entries.at(-1)?.id ?? "")

  useLayoutEffect(() => {
    const row = scrollRootRef.current
    if (!row) return
    const measure = () => {
      const available = row.clientHeight - AGENT_CHAT_HEADER_HEIGHT - USER_MESSAGE_RAIL_BOTTOM_CLEARANCE
      const fitted = userMessageRailItemSize(available, entries.length)
      const next = Math.max(USER_MESSAGE_RAIL_ITEM_MIN, Math.floor(fitted / 2))
      setItemSize((current) => current === next ? current : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [entries.length, scrollRootRef])

  const entryKey = useMemo(() => entries.map((entry) => entry.id).join("\0"), [entries])

  useEffect(() => {
    const row = scrollRootRef.current
    const viewport = row?.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')
    if (!viewport) return

    // Measure only after the gesture ends. Reading bubble positions during
    // scroll forces layout on every frame, and sticky bubbles make an
    // IntersectionObserver fire continuously.
    const update = () => {
      const active = activeUserMessageTurnId(viewport)
      if (active) setActiveId((current) => current === active ? current : active)
    }

    update()
    let timer = 0
    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(update, 120)
    }
    viewport.addEventListener("scroll", schedule, { passive: true })
    viewport.addEventListener("scrollend", update)
    return () => {
      window.clearTimeout(timer)
      viewport.removeEventListener("scroll", schedule)
      viewport.removeEventListener("scrollend", update)
    }
  }, [entryKey, scrollRootRef])

  const items = useMemo(() => entries.map((entry) => ({
    id: entry.id,
    label: entry.label || emptyLabel,
  })), [emptyLabel, entries])

  const renderPreview = useCallback((item: PreviewRailItem) => {
    const entry = byId.get(item.id)
    if (!entry) return null
    return <UserMessageRailPreview entry={entry} fallback={emptyLabel} />
  }, [byId, emptyLabel])

  if (!show) return null

  // Below 74.5rem (72.25rem inside pl-4/pr-5), the inline card leaves less
  // than 4rem per gutter. Keep the rail's hit area clear of the message text.
  return (
    <div
      data-slot="user-message-rail"
      className="absolute inset-y-0 left-2 z-20 hidden w-12 @min-[864px]/agent-message:block group-data-[details-inline]/session:@max-[72.25rem]/agent-message:w-8"
      style={{
        "--user-message-rail-top": `${AGENT_CHAT_HEADER_HEIGHT}px`,
        "--user-message-rail-bottom": `${USER_MESSAGE_RAIL_BOTTOM_CLEARANCE}px`,
      } as CSSProperties}
    >
      <PreviewRail
        items={items}
        label={t("agentMessage.userMessageRail")}
        activeId={resolvedActiveId}
        onActiveChange={setActiveId}
        onItemSelect={(item) => {
          const entry = byId.get(item.id)
          if (entry) onJump(entry)
        }}
        highlightActive
        itemSize={itemSize}
        renderPreview={renderPreview}
        className="z-30 h-full min-h-0"
        railClassName="box-border min-h-0 max-h-full w-full pt-(--user-message-rail-top) pb-(--user-message-rail-bottom) [&>button]:w-full"
        previewContainerClassName="top-(--user-message-rail-top) bottom-(--user-message-rail-bottom) left-full right-auto w-72"
        previewClassName="w-72 max-w-none"
      />
    </div>
  )
}

function UserMessageRailPreview({
  entry,
  fallback,
}: {
  entry: UserMessageRailEntry
  fallback: string
}) {
  const reply = useMemo(() => userMessageRailReply(entry.replies), [entry.replies])
  return (
    <div
      data-slot="preview-rail-card"
      className="w-72 rounded-[calc(var(--radius-2xl)-4px)] border border-border bg-card px-[calc((var(--radius-2xl)-4px)/2-1px+2px)] py-[calc((var(--radius-2xl)-4px)/2-1px+2px)] shadow-sm"
    >
      <p data-slot="preview-rail-title" className="truncate text-xs text-foreground">
        {entry.label || fallback}
      </p>
      {reply ? <RailReply text={reply} /> : null}
    </div>
  )
}

function RailReply({ text }: { text: string }) {
  // The end-of-text cover hides the suffix when the reply fits. On overflow
  // it falls below the clipped box, revealing the suffix on the second line.
  // No DOM write/measure loop is needed when the pointer changes previews.
  return (
    <div
      data-slot="preview-rail-description"
      className="relative mt-[calc(0.25rem+1px)] max-h-[2lh] overflow-hidden pr-[2em] text-xs leading-5 font-medium text-muted-foreground [overflow-wrap:anywhere] before:absolute before:right-0 before:bottom-0 before:content-['......'] after:absolute after:right-0 after:h-[1lh] after:w-[2em] after:bg-card after:content-['']"
    >
      {text}
    </div>
  )
}
