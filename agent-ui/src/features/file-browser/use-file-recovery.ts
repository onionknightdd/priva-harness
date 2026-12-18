import * as React from "react"
import { useDraftSelector, useDraftStore, useDraftTotal, useFileScope } from "@/features/drafts/draft-context"
import { useOptionalWorkspaceFiles } from "@/features/workspace/workspace-files-context"
import { isFileDraft } from "../drafts/draft-store"
import { getFileBrowserParentPath } from "./file-browser-data"
import { useFileBrowser } from "./use-file-browser"
import type { useTreePanelVisibility } from "./use-tree-panel-visibility"

type View = { paths: string[]; active: string | null; directory: string | null; tree: boolean; expanded: string[] }
export const RecoveredTree = React.createContext<{ initial?: string[]; update: (paths: string[]) => void } | null>(null)

type Restoration = { request: number; selected?: string; view?: View }

// This runs above the lazy preview UI. The directory, saved view and selected
// file can load while the module is downloading and the panel is opening.
export function useRecoverableBrowser(active = true, compact = false) {
  const browser = useFileBrowser()
  const workspace = useOptionalWorkspaceFiles()
  const files = compact ? workspace : null
  const request = files?.resumeNonce ?? 0
  const linked = Boolean(files?.pendingFilePath || files?.pendingDirectory)
  const store = useDraftStore()
  const scope = useFileScope()
  const ready = useDraftSelector((_, loaded) => loaded)
  const total = useDraftTotal(scope)
  const [restored, setRestored] = React.useState<Restoration>()
  const { rootPath, restoreTabs, restoreFolders } = browser
  const showing = files?.showingDrafts

  React.useEffect(() => {
    if (!store || !ready || !active || restored?.request === request) return
    if (linked || !total) {
      setRestored({ request })
      return
    }

    let cancelled = false
    const restore = async () => {
      const view = await store.json<View>({ scope, kind: "view", path: "" })
      if (cancelled) return
      const pending = store.getSnapshot().entries.filter(d => isFileDraft(d) && d.scope === scope && d.count)
      if (!pending.length) return
      const paths = [...new Set([...(view?.paths ?? []), ...pending.map(item => item.path)])]
      const selected = pending.find(item => item.path === view?.active) ?? pending.reduce((a, b) => a.updated > b.updated ? a : b)
      store.prefetch({ scope, kind: "annotations", path: selected.path })
      restoreTabs(paths, selected.path)
      setRestored({ request, selected: selected.path, view })
    }
    void restore().catch(() => {
      if (cancelled) return
      showing?.(undefined)
      store.report("read")
    })
    return () => { cancelled = true }
  }, [store, ready, scope, active, restored, request, linked, total, restoreTabs, showing])

  React.useEffect(() => {
    if (!rootPath || !restored?.selected) return
    const { view, selected } = restored
    const branches = new Set(view?.expanded)
    const folder = getFileBrowserParentPath(selected)
    if (folder) branches.add(folder)
    if (view?.directory) branches.add(view.directory)
    void restoreFolders([...branches]).catch(() => store?.report("read"))
  }, [store, rootPath, restored, restoreFolders])

  const openPaths = React.useMemo(() => new Set(browser.openedFiles.map(file => file.path)), [browser.openedFiles])
  const allOpen = useDraftSelector(items => items.every(d => d.scope !== scope || !isFileDraft(d) || !d.count || openPaths.has(d.path)))
  const restoring = !linked && restored?.request !== request
  React.useLayoutEffect(() => {
    if (!showing || !active || (!allOpen && !restoring) || !total) return
    showing(scope)
    return () => showing(undefined)
  }, [showing, scope, active, allOpen, restoring, total])
  return { ...browser, restored, linked, request, total }
}

export function useFileRecovery(browser: ReturnType<typeof useRecoverableBrowser>, panels: ReturnType<typeof useTreePanelVisibility>,
  active: boolean, showFiles: () => void) {
  const { total, restored, request } = browser
  const store = useDraftStore()
  const scope = useFileScope()
  const savedView = React.useRef("")
  const [expanded, setExpanded] = React.useState(restored?.view?.expanded)
  const apply = React.useEffectEvent((view: View | undefined) => {
    showFiles()
    if (view) {
      savedView.current = JSON.stringify(view)
      panels.setVisibility(view.tree, true)
      setExpanded(view.expanded)
    }
  })
  const applied = React.useRef<Restoration | undefined>(undefined)
  React.useLayoutEffect(() => {
    if (restored?.selected) apply(restored.view)
  }, [restored])

  const view = total ? JSON.stringify({ paths: browser.openedFiles.map(f => f.path), active: browser.activeFileId,
    directory: browser.currentDirectory, tree: panels.treeVisible, expanded: expanded ?? [] }) : ""
  React.useEffect(() => {
    if (!store || !active || restored?.request !== request) return
    if (applied.current !== restored) {
      applied.current = restored
      if (restored.view) return
    }
    const target = { scope, kind: "view" as const, path: "" }
    if (!total) { savedView.current = ""; store.remove(target) }
    else if (browser.activeFileId && view !== savedView.current) {
      savedView.current = view
      store.save(target, JSON.parse(view), {}, 1500)
    }
  }, [store, scope, active, restored, request, total, browser.activeFileId, view])
  const initial = restored?.view?.expanded
  return React.useMemo(() => ({ initial, update: setExpanded }), [initial])
}
