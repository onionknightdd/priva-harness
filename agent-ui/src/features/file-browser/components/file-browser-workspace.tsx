import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { cn } from "@/lib/utils"

import { PREVIEW_MIN_WIDTH, TREE_MIN_WIDTH, type useTreePanelVisibility } from "../use-tree-panel-visibility"

export function FileBrowserWorkspace({
  children, treePane, treePaneId, narrow, panels,
}: {
  children: ReactNode
  treePane: ReactNode
  treePaneId: string
  narrow: boolean
  panels: ReturnType<typeof useTreePanelVisibility>
}) {
  const { t } = useTranslation()
  const { treeVisible, transitioning, instant } = panels
  const split = !narrow && treeVisible && !transitioning
  const hidden = !treeVisible && !transitioning

  // The same tree and preview stay mounted across the container breakpoint.
  // Only the tree leaves the flex layout when it floats over the preview.
  return (
    <ResizablePanelGroup
      orientation="horizontal"
      data-file-panes={narrow ? "overlay" : "split"}
      className={cn(
        "relative isolate min-h-0 flex-1",
        narrow && "[&>[data-file-tree-panel]]:absolute! [&>[data-file-tree-panel]]:inset-y-0 [&>[data-file-tree-panel]]:left-0 [&>[data-file-tree-panel]]:z-10 [&>[data-file-tree-panel]]:w-[min(280px,calc(100%_-_64px))]! [&>[data-file-preview-panel]]:flex-1!",
        narrow && hidden && "[&>[data-file-tree-panel]]:pointer-events-none"
      )}
      onLayoutChanged={(_layout, meta) => {
        if (meta.isUserInteraction) panels.markUserResize()
      }}
    >
      <ResizablePanel
        data-file-tree-panel=""
        panelRef={panels.treePanelRef}
        className={cn("flex! min-h-0! min-w-0! justify-end", narrow ? "overflow-visible!" : "overflow-hidden!")}
        defaultSize="30%"
        minSize={split ? TREE_MIN_WIDTH : 0}
        maxSize={!narrow && hidden ? 0 : "100%"}
      >
        <div
          id={treePaneId}
          ref={panels.treePaneContentRef}
          data-file-tree-pane=""
          inert={!treeVisible}
          aria-hidden={!treeVisible}
          className={cn(
            "flex h-full min-w-0 flex-1 bg-card",
            narrow && "border-r shadow-lg",
            narrow && !instant && "motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-drawer",
            narrow && hidden && "-translate-x-[calc(100%+1rem)]",
            !narrow && hidden && "invisible"
          )}
        >
          {treePane}
        </div>
      </ResizablePanel>
      <ResizableHandle
        aria-label={t("fileBrowser.resizePanels")}
        disabled={!split}
        className={cn((narrow || hidden) && "hidden")}
      />
      <ResizablePanel
        data-file-preview-panel=""
        minSize={narrow ? 0 : PREVIEW_MIN_WIDTH}
        className="relative isolate flex! min-h-0! min-w-0! overflow-hidden!"
      >
        {children}
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
