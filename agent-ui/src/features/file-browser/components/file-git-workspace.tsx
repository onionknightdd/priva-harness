import { useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { GitPreviewPane, GitRepositoryHeader, GitTreePane, type GitSelection, type GitTab } from "@/features/git/git-panels"
import { GitNotice } from "@/features/git/git-ui-primitives"
import type { GitRepositoryController } from "@/features/git/use-git-repository"
import { cn } from "@/lib/utils"

/** Keep both panes mounted when the container becomes a single-column browser. */
export function FileGitWorkspace({ active, controller, onOpenFile, narrow, compact }: {
  active: boolean
  controller: GitRepositoryController
  onOpenFile: (path: string) => void
  narrow: boolean
  compact: boolean
}) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<GitTab>("changes")
  const [selections, setSelections] = useState<Record<GitTab, GitSelection | null>>({ changes: null, history: null })
  const [previewVisible, setPreviewVisible] = useState(false)
  const selection = selections[tab]
  const showPreview = previewVisible && Boolean(selection) && Boolean(controller.repository?.root)
  const tree = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const focusNavigation = useRef(false)
  const select = (next: GitSelection | null) => {
    setSelections((previous) => ({ ...previous, [tab]: next }))
    if (narrow && !showPreview && next) {
      focusNavigation.current = true
      setPreviewVisible(true)
    }
  }
  useLayoutEffect(() => {
    if (!focusNavigation.current) return
    focusNavigation.current = false
    const target = showPreview ? preview.current?.querySelector("button")
      : tree.current?.querySelector<HTMLButtonElement>(`[data-git-tab="${tab}"] button[aria-pressed="true"]`) ?? tree.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
    target?.focus({ preventScroll: true })
  }, [showPreview, tab])

  return <section aria-label="Git" data-git-workspace data-narrow={narrow}
    className={cn("@container/git flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border bg-background", compact ? "rounded-lg" : "rounded-xl")}>
    <div hidden={narrow && showPreview} inert={narrow && showPreview} className="shrink-0">
      <GitRepositoryHeader controller={controller} />
    </div>
    {controller.actionError && <div className="max-h-20 shrink-0 overflow-auto border-b bg-status-error/5"><GitNotice error>{controller.actionError}</GitNotice></div>}
    {controller.actionMessage && !controller.actionError && <div className="max-h-16 shrink-0 overflow-auto border-b whitespace-pre-wrap"><GitNotice>{controller.actionMessage}</GitNotice></div>}
    <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1 [&>[data-git-hidden=true]]:hidden! [&>[data-git-full=true]]:flex-1!">
      <ResizablePanel id="git-tree" defaultSize="34%" minSize={narrow ? 0 : 252}
        data-git-hidden={narrow && showPreview} data-git-full={narrow && !showPreview}
        className="flex! min-h-0! min-w-0! flex-col overflow-hidden!">
        <div ref={tree} className="flex min-h-0 flex-1 flex-col bg-sidebar/50" inert={narrow && showPreview} aria-hidden={narrow && showPreview}>
          <GitTreePane controller={controller} tab={tab} onTabChange={setTab} active={active} autoSelect={!narrow} selection={selection} onSelectionChange={select} />
        </div>
      </ResizablePanel>
      <ResizableHandle aria-label={t("fileBrowser.resizePanels")} disabled={narrow} className={narrow ? "hidden" : undefined} />
      <ResizablePanel id="git-preview" minSize={narrow ? 0 : 280}
        data-git-hidden={narrow && !showPreview} data-git-full={narrow && showPreview}
        className="flex! min-h-0! min-w-0! overflow-hidden!">
        <div ref={preview} className="flex min-h-0 min-w-0 flex-1" inert={narrow && !showPreview} aria-hidden={narrow && !showPreview}>
          <GitPreviewPane controller={controller} tab={tab} active={active && (!narrow || showPreview)} selection={selection} onSelectionChange={select}
            onBack={narrow ? () => { focusNavigation.current = true; setPreviewVisible(false) } : undefined} onOpenFile={onOpenFile} />
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  </section>
}
