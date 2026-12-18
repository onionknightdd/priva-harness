import { useRecordDraft } from "@/features/drafts/use-record-draft"
import * as React from "react"
import { ArrowLeftIcon, BotIcon, FileTextIcon, LockKeyholeIcon, SparklesIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Switch } from "@/components/motion/switch"
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { TooltipHint } from "@/components/ui/tooltip"
import type { ResolveMarkdownRelativeLink } from "@/features/files/preview/renderers/relative-markdown-links"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"
import {
  fetchMemoryDetail,
  fetchMemoryList,
  findMemoryLinkTarget,
  organizeMemoryList,
  toggleAutoMemory,
  type AutoMemoryProject,
  type MemoryAgentGroup,
  type MemoryDetail,
  type MemoryEntry,
  type MemoryList,
} from "./agent-resource-api"
import { errorMessage, type ResourceQuery } from "./resource-api"
import { createResourceCache, useResource } from "./resource-hooks"
import { ResourceListHeader } from "./resource-list-header"
import { ResourceEmpty, ResourceErrorState, ResourceLoading, ResourceSection, savingSwitchClass } from "./resource-shared"

const MemoryDetailPane = React.lazy(async () => ({ default: (await import("./memory-detail")).MemoryDetailPane }))

function patchMemoryItem(list: MemoryList, updated: MemoryDetail): MemoryList {
  return {
    ...list,
    groups: list.groups.map((group) => ({
      ...group,
      items: group.items.map((item) => item.id === updated.id ? {
        ...item,
        exists: updated.exists,
        size: updated.size,
        canDelete: updated.canDelete,
        enabled: updated.enabled,
      } : item),
    })),
  }
}

function patchAutoMemory(list: MemoryList, updated: AutoMemoryProject): MemoryList {
  return {
    ...list,
    autoMemory: list.autoMemory.map((entry) => entry.cwd === updated.cwd ? updated : entry),
    groups: list.groups.map((group) => group.source.id !== updated.sourceId ? group : {
      ...group,
      items: group.items.map((item) => item.kind === "auto" ? { ...item, enabled: updated.enabled } : item),
    }),
  }
}

export function MemoryPage() {
  const { runHarnessId } = useHarness()
  const { t } = useTranslation()
  if (!runHarnessId) return <ResourceEmpty text={t("resources.unsupported")} />
  return <MemoryBrowser key={`memory:${runHarnessId}`} harness={runHarnessId} />
}

export function MemoryBrowser({ harness }: { harness: ResourceQuery["harness"] }) {
  const { t } = useTranslation()
  const mobile = useIsMobile()
  const [revision, refresh] = React.useReducer((value: number) => value + 1, 0)
  const [search, setSearch] = React.useState("")
  const [selected, setSelected] = React.useState<string | null>(null)
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState("")
  const [pendingDiscard, setPendingDiscard] = React.useState<(() => void) | null>(null)
  const [togglingCwds, setTogglingCwds] = React.useState<string[]>([])
  const [toggleErrors, setToggleErrors] = React.useState<Record<string, string>>({})
  const togglingRef = React.useRef(new Set<string>())

  const query = React.useMemo<ResourceQuery>(() => ({ harness }), [harness])
  const detailScope = React.useMemo(() => ({ query, revision, statusVersion: 0, cache: createResourceCache<MemoryDetail>() }), [query, revision])
  const activeScope = React.useRef(detailScope)
  React.useLayoutEffect(() => { activeScope.current = detailScope }, [detailScope])

  const list = useResource<MemoryList>("memory", query, revision)
  const detail = useResource<MemoryDetail>(selected ? `memory/${selected}` : null, detailScope.query, detailScope.revision, detailScope.cache)
  const [syncedList, setSyncedList] = React.useState<{ scope: typeof detailScope; list: MemoryList | null } | null>(null)
  const listData = syncedList?.scope === detailScope ? syncedList.list ?? list.data : list.data

  const organized = React.useMemo(
    () => (listData ? organizeMemoryList(listData, search) : null),
    [listData, search],
  )
  const hasSearch = search.trim().length > 0
  const [original, setOriginal] = React.useState<{ id: string; revision: string }>()
  const draftBase = original?.id === detail.data?.id ? original?.revision : undefined
  const memory = useRecordDraft<string>("memory", detail.data?.source.writable ? JSON.stringify([harness, detail.data.id]) : undefined,
    (value, _, base) => {
      if (!detail.data || !base) return
      setOriginal({ id: detail.data.id, revision: base })
      setDraft(value)
      setEditing(true)
    }, { scope: "resources", base: draftBase ?? detail.data?.revision })
  const isDirty = editing && detail.data !== null && draft !== detail.data.content

  const guardUnsaved = React.useCallback((action: () => void) => {
    if (isDirty) setPendingDiscard(() => action)
    else action()
  }, [isDirty])

  const selectItem = React.useCallback((id: string) => {
    if (id === selected) return
    guardUnsaved(() => {
      setEditing(false)
      setDraft("")
      setSelected(id)
    })
  }, [selected, guardUnsaved])

  const handleRefresh = React.useCallback(() => {
    guardUnsaved(() => {
      setEditing(false)
      setDraft("")
      setToggleErrors({})
      refresh()
    })
  }, [guardUnsaved])

  const handleSaved = React.useCallback(async (updated: MemoryDetail) => {
    if (activeScope.current !== detailScope) return
    const statusVersion = ++detailScope.statusVersion
    detailScope.cache.set(`memory/${updated.id}`, {
      promise: Promise.resolve(updated),
      state: { data: updated, loading: false, error: null },
    })
    setEditing(false)
    setDraft(updated.content)
    setSyncedList((current) => {
      const base = current?.scope === detailScope ? current.list ?? list.data : list.data
      return { scope: detailScope, list: base ? patchMemoryItem(base, updated) : null }
    })
    try {
      const next = await fetchMemoryList(detailScope.query)
      if (activeScope.current !== detailScope || statusVersion !== detailScope.statusVersion) return
      setSyncedList({ scope: detailScope, list: next })
    } catch {
      // Keep the already-saved in-place patch if background refresh fails.
    }
  }, [detailScope, list.data])

  const handleDeleted = React.useCallback((deletedId: string) => {
    setEditing(false)
    setDraft("")
    setSelected((current) => (current === deletedId ? null : current))
    refresh()
  }, [])

  const handleReload = React.useCallback(async (): Promise<MemoryDetail> => {
    if (!selected) throw new Error("No memory file selected")
    const fresh = await fetchMemoryDetail(detailScope.query, selected)
    if (activeScope.current === detailScope) {
      const statusVersion = ++detailScope.statusVersion
      detailScope.cache.set(`memory/${selected}`, {
        promise: Promise.resolve(fresh),
        state: { data: fresh, loading: false, error: null },
      })
      setSyncedList((current) => {
        const base = current?.scope === detailScope ? current.list ?? list.data : list.data
        return { scope: detailScope, list: base ? patchMemoryItem(base, fresh) : null }
      })
      void fetchMemoryList(detailScope.query).then((next) => {
        if (activeScope.current !== detailScope || statusVersion !== detailScope.statusVersion) return
        setSyncedList({ scope: detailScope, list: next })
      }, () => undefined)
    }
    return fresh
  }, [detailScope, list.data, selected])

  const handleToggleAuto = React.useCallback(async (projectCwd: string, enabled: boolean) => {
    if (togglingRef.current.has(projectCwd)) return
    togglingRef.current.add(projectCwd)
    setTogglingCwds([...togglingRef.current])
    setToggleErrors((current) => {
      if (!(projectCwd in current)) return current
      const next = { ...current }
      delete next[projectCwd]
      return next
    })
    try {
      const updated = await toggleAutoMemory({ harness: detailScope.query.harness, cwd: projectCwd }, enabled)
      if (activeScope.current !== detailScope) return
      for (const entry of detailScope.cache.values()) {
        const cached = entry.state.data
        if (cached && cached.sourceId === updated.sourceId && cached.kind === "auto") {
          entry.state = { ...entry.state, data: { ...cached, enabled: updated.enabled } }
        }
      }
      setSyncedList((current) => {
        const base = current?.scope === detailScope ? current.list ?? list.data : list.data
        return { scope: detailScope, list: base ? patchAutoMemory(base, updated) : null }
      })
    } catch (reason) {
      if (activeScope.current !== detailScope) return
      setToggleErrors((current) => ({ ...current, [projectCwd]: errorMessage(reason) }))
    } finally {
      togglingRef.current.delete(projectCwd)
      setTogglingCwds([...togglingRef.current])
    }
  }, [detailScope, list.data])

  const renderItem = (entry: MemoryEntry, nested = false) => {
    const { item, source, displayName } = entry
    const isSelected = selected === item.id
    return (
      <div key={item.id} className={nested ? "pl-3" : undefined}>
        <TooltipHint content={`${displayName}\n${source.label}\n${item.path}`}>
          <Button
            variant="ghost"
            className={cn(
              "h-[26px] w-full justify-start gap-2 border-0 px-2 py-[3px] text-left text-xs motion-reduce:transition-none",
              isSelected && "bg-accent text-accent-foreground",
            )}
            data-memory-item={item.id}
            aria-pressed={isSelected}
            onClick={() => selectItem(item.id)}
          >
            <FileTextIcon aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", !item.exists && "opacity-60")} />
            <span className={cn("min-w-0 flex-1 truncate", !item.exists && "text-muted-foreground")}>{displayName}</span>
            {!source.writable && <LockKeyholeIcon className="size-3 shrink-0 text-muted-foreground" aria-label={t("resources.readOnly")} />}
            {source.level === "local" && <Badge variant="outline" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">{t("resources.local")}</Badge>}
            {!item.exists && <Badge variant="secondary" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">{t("resources.memoryNotCreated")}</Badge>}
            {!item.enabled && <Badge variant="secondary" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">{t(item.kind === "instruction" ? "resources.memoryInactive" : "resources.disabled")}</Badge>}
          </Button>
        </TooltipHint>
      </div>
    )
  }

  const renderAgentGroup = (agent: MemoryAgentGroup) => (
    <div key={agent.source.id} className="mt-1.5" data-agent-memory={agent.source.id}>
      <TooltipHint content={`${agent.source.label}\n${agent.source.path}`}>
        <div className="flex min-h-[26px] items-center gap-1.5 px-2 py-0.5 text-xs font-medium text-muted-foreground">
          <BotIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("resources.memoryAgentGroup", { name: agent.agentName })}</span>
          {agent.source.level === "local" && <Badge variant="outline" className="h-4 shrink-0 px-1.5 py-0 text-[10px] leading-none">{t("resources.local")}</Badge>}
        </div>
      </TooltipHint>
      {agent.items.length > 0
        ? agent.items.map((entry) => renderItem(entry, true))
        : <p className="px-5 py-1 text-[11px] text-muted-foreground/80">{t("resources.memoryAgentEmpty")}</p>}
    </div>
  )

  const rail = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b p-4">
        <ResourceListHeader kind="memory" query={search} onQueryChange={setSearch} loading={list.loading} onRefresh={handleRefresh} />
      </div>
      <div className="@container min-h-0 flex-1 overflow-y-auto p-2" data-file-tree-scroll aria-label={t("resources.sources")}>
        {list.loading ? <ResourceLoading /> : list.error ? <ResourceErrorState message={list.error} retry={handleRefresh} /> : !organized || !organized.hasMatches ? <ResourceEmpty compact text={t(hasSearch ? "resources.noMatches" : "resources.empty")} /> : <>
          {(organized.global.instructions.length > 0 || organized.global.agents.length > 0) && (
            <ResourceSection title={t("resources.globalMemory")} defaultOpen forceOpen={hasSearch}>
              {organized.global.instructions.map((entry) => renderItem(entry))}
              {organized.global.agents.map((agent) => renderAgentGroup(agent))}
            </ResourceSection>
          )}
          {organized.projects.map((project, index) => {
            const isToggling = togglingCwds.includes(project.cwd)
            const toggleError = toggleErrors[project.cwd]
            return (
              <ResourceSection key={project.cwd} title={project.name} prefix={t("resources.project")} path={project.cwd} defaultOpen={index === 0} forceOpen={hasSearch}>
                {project.instructions.map((entry) => renderItem(entry))}
                {project.autoMemory && (
                  <div className={cn(project.instructions.length > 0 && "mt-1.5 border-t border-border/60 pt-1.5")} data-auto-memory={project.cwd}>
                    <div className="flex min-h-[28px] items-center justify-between gap-2 px-2 py-0.5">
                      <TooltipHint content={`${t("resources.autoMemory")}\n${project.autoMemory.config.path}\n${project.autoMemory.config.settingsPath}`}>
                        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                          <SparklesIcon aria-hidden className="size-3.5 shrink-0" />
                          <span className="truncate">{t("resources.autoMemory")}</span>
                        </div>
                      </TooltipHint>
                      <TooltipHint content={!project.autoMemory.config.canToggle ? (project.autoMemory.config.reason ?? t("resources.memoryAutoControlled")) : t("resources.memoryAutoToggleHint")}>
                        <span className="inline-flex shrink-0" aria-busy={isToggling || undefined}>
                          <Switch
                            size="sm"
                            className={project.autoMemory.config.canToggle ? savingSwitchClass : undefined}
                            checked={project.autoMemory.config.enabled}
                            disabled={!project.autoMemory.config.canToggle || isToggling}
                            ariaLabel={t("resources.memoryAutoToggle", { project: project.name })}
                            onCheckedChange={(enabled) => void handleToggleAuto(project.cwd, enabled)}
                          />
                        </span>
                      </TooltipHint>
                    </div>
                    {!project.autoMemory.config.canToggle && project.autoMemory.config.reason && (
                      <p className="px-2 pb-1 text-[11px] leading-4 text-muted-foreground">{project.autoMemory.config.reason}</p>
                    )}
                    {toggleError && (
                      <p role="alert" className="px-2 pb-1 text-[11px] leading-4 text-destructive">{toggleError}</p>
                    )}
                    {project.autoMemory.items.length > 0
                      ? project.autoMemory.items.map((entry) => renderItem(entry, true))
                      : <p className="px-5 py-1 text-[11px] text-muted-foreground/80">{t("resources.memoryAutoEmpty")}</p>}
                  </div>
                )}
                {project.agents.map((agent) => renderAgentGroup(agent))}
              </ResourceSection>
            )
          })}
          {organized.ancestors.map((ancestor) => (
            <ResourceSection key={ancestor.cwd} title={ancestor.name} prefix={t("resources.ancestor")} path={ancestor.cwd} forceOpen={hasSearch}>
              {ancestor.instructions.map((entry) => renderItem(entry))}
            </ResourceSection>
          ))}
        </>}
      </div>
      {(listData?.diagnostics.length ?? 0) > 0 && (
        <details className="max-h-44 overflow-auto border-t p-4 text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t("resources.diagnostics")} ({listData?.diagnostics.length})</summary>
          {listData?.diagnostics.map((entry, index) => (
            <p key={`${entry.path}:${index}`} className="mt-2 break-words">
              <span className="font-medium">{entry.path}</span><br />{entry.message}
            </p>
          ))}
        </details>
      )}
    </div>
  )

  const currentDetail = detail.data
  const resolveRelativeLink = React.useMemo<ResolveMarkdownRelativeLink | undefined>(() => {
    if (!currentDetail || !listData) return undefined
    return (target) => {
      const match = findMemoryLinkTarget(listData, currentDetail, target)
      if (!match) return null
      return {
        label: match.path,
        onNavigate: () => selectItem(match.id),
      }
    }
  }, [currentDetail, listData, selectItem])

  const pane = (
    <div className="flex h-full min-h-0 flex-col">
      {mobile && selected && (
        <Button className="m-2 w-fit" variant="ghost" size="sm" onClick={() => guardUnsaved(() => { setEditing(false); setDraft(""); setSelected(null) })}>
          <ArrowLeftIcon />{t("resources.back")}
        </Button>
      )}
      {detail.loading ? <ResourceLoading /> : detail.error ? <ResourceErrorState message={detail.error} retry={handleRefresh} /> : !detail.data ? <ResourceEmpty text={t("resources.memorySelect")} /> : (
        <React.Suspense fallback={<ResourceLoading />}>
          <MemoryDetailPane
            key={`${detail.data.id}:${revision}`}
            detail={detail.data}
            query={detailScope.query}
            editing={editing}
            draft={draft}
            draftBase={draftBase}
            onEditingChange={setEditing}
            onDraftChange={value => {
              setDraft(value)
              if (value === detail.data?.content) memory.clear()
              else memory.save(value)
            }}
            onSaved={async value => { setOriginal(undefined); memory.clear(); await handleSaved(value) }}
            onDeleted={id => { memory.clear(); handleDeleted(id) }}
            onReload={handleReload}
            onRequestDiscard={guardUnsaved}
            resolveRelativeLink={resolveRelativeLink}
          />
        </React.Suspense>
      )}
    </div>
  )

  return (
    <section className="flex min-h-0 flex-1 overflow-hidden border-t">
      {mobile ? (
        <div className="min-h-0 w-full">{selected ? pane : rail}</div>
      ) : (
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel defaultSize="33.333%" minSize="25%" maxSize="60%">{rail}</ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="66.667%" minSize="30%">{pane}</ResizablePanel>
        </ResizablePanelGroup>
      )}
      <AlertDialog open={pendingDiscard !== null} onOpenChange={(open) => { if (!open) setPendingDiscard(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("resources.memoryDiscardTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("resources.memoryDiscardHint")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setPendingDiscard(null)}>{t("resources.memoryKeepEditing")}</Button>
            <Button variant="destructive" onClick={() => {
              setOriginal(undefined)
              memory.clear()
              const action = pendingDiscard
              setPendingDiscard(null)
              action?.()
            }}>{t("resources.memoryDiscardConfirm")}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
