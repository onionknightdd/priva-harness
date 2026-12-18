import * as React from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useTranslation } from "react-i18next"
import { useActiveSession } from "@/features/chat-session"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { EASE_IN_OUT, EASE_OUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import { DraftContext, FileScope, Route, useDraftRoute, useDraftTotal } from "./draft-context"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { downloadDraft } from "./download-draft"
import { DraftStore, sessionScope, UNSCOPED } from "./draft-store"

function DraftStatus({ store }: { store: DraftStore }) {
  const { t } = useTranslation()
  const issue = React.useSyncExternalStore(store.subscribe, () => store.getSnapshot().issue, () => undefined)
  const conflict = store.conflict
  const download = async () => {
    const conflict = store.conflict
    if (!conflict?.body) return
    await downloadDraft(conflict.header, conflict.body).catch(() => store.report("read"))
  }
  return issue ? <div role="alert" className="fixed bottom-3 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-xl border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
    {t(`drafts.${issue}`)}
    {issue === "conflict" && conflict?.body && <Button variant="link" size="xs" type="button" className="ml-2" onClick={() => void download()}>{t("drafts.download")}</Button>}
  </div> : null
}

export function DraftProvider({ children, chat }: React.PropsWithChildren<{ chat: boolean }>) {
  const [store] = React.useState(() => new DraftStore())
  const { activeSession, runSessionId } = useActiveSession()
  const { runHarnessId } = useHarness()
  const id = activeSession?.sessionId ?? runSessionId
  const session = id && runHarnessId ? sessionScope(runHarnessId, id) : UNSCOPED
  const route = React.useMemo(() => ({ session, chat }), [session, chat])
  React.useEffect(() => {
    const refresh = () => { void store.init() }
    const visibility = () => document.hidden ? store.flush() : refresh()
    const warn = (event: BeforeUnloadEvent) => {
      if (store.hasPending && store.getSnapshot().issue) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    refresh()
    window.addEventListener("beforeunload", warn)
    window.addEventListener("online", refresh)
    window.addEventListener("pagehide", store.flush)
    document.addEventListener("visibilitychange", visibility)
    return () => {
      window.removeEventListener("online", refresh)
      window.removeEventListener("pagehide", store.flush)
      document.removeEventListener("visibilitychange", visibility)
      window.removeEventListener("beforeunload", warn)
      store.dispose()
    }
  }, [store])
  return <DraftContext.Provider value={store}>
    <Route.Provider value={route}>
      <FileScope.Provider value={chat ? session : UNSCOPED}>{children}</FileScope.Provider>
    </Route.Provider>
    <DraftStatus store={store} />
  </DraftContext.Provider>
}

export function DraftBadge({ count, scope, className }: { count: number; scope?: string; className?: string }) {
  const reduce = useReducedMotion()
  const { t } = useTranslation()
  return <AnimatePresence>
    {count > 0 && <motion.span key="pending" layoutId={scope && !reduce ? "draft-" + scope : undefined}
      data-draft-count={count} role="img" aria-label={t("drafts.pending", { count })}
      initial={reduce ? false : { opacity: 0, transform: "scale(0.93)" }} animate={{ opacity: 1, transform: "scale(1)" }}
      exit={{ opacity: 0, transform: reduce ? "none" : "scale(0.93)" }}
      transition={{ duration: reduce ? 0 : 0.14, ease: EASE_OUT, layout: { duration: 0.22, ease: EASE_IN_OUT } }}
      className={cn("pointer-events-none inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-white tabular-nums ring-1 ring-background", className)}>
      <motion.span key={count} initial={reduce ? false : { opacity: 0.4 }} animate={{ opacity: 1 }} transition={{ duration: 0.14, ease: EASE_OUT }}>
        {count > 99 ? "99+" : count}
      </motion.span>
    </motion.span>}
  </AnimatePresence>
}

export function DraftTokens({ notes, edits, className }: { notes: number; edits: number; className?: string }) {
  const { t } = useTranslation()
  if (!notes && !edits) return null
  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-1 tabular-nums motion-safe:transition-opacity motion-safe:duration-150 starting:opacity-0", className)}>
      {notes > 0 && <Badge data-draft-token="notes" className="rounded-md bg-sky-500/10 px-1.5 text-[11px] text-sky-700 dark:text-sky-300">
        {t("drafts.notes", { count: notes })}
      </Badge>}
      {edits > 0 && <Badge data-draft-token="edits" className="rounded-md bg-violet-500/10 px-1.5 text-[11px] text-violet-700 dark:text-violet-300">
        {t("drafts.edits", { count: edits })}
      </Badge>}
    </span>
  )
}

export function SessionBadge({ id, active }: { id: string; active: boolean }) {
  const { runHarnessId } = useHarness()
  const { chat } = useDraftRoute()
  const scope = sessionScope(runHarnessId ?? "", id)
  const count = useDraftTotal(scope)
  if (!count || (active && chat)) return null
  return (
    <span data-wide-draft={count > 9 || undefined} className="pointer-events-none ml-auto inline-flex shrink-0 translate-x-[64px] overflow-visible! transition-transform duration-150 ease-out group-hover/menu-sub-item:translate-x-0 group-focus-within/menu-sub-item:translate-x-0 group-has-[[aria-expanded=true]]/menu-sub-item:translate-x-0 motion-reduce:transition-none">
      <DraftBadge count={count} scope={scope} className="ring-sidebar" />
    </span>
  )
}
