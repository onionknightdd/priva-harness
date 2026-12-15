import type { CSSProperties, ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { cn } from "@/lib/utils"

import { useFilePaneTransition } from "../use-file-pane-transition"
import { PREVIEW_MIN_WIDTH, TREE_MIN_WIDTH, type useTreePanelVisibility } from "../use-tree-panel-visibility"

export function FileBrowserWorkspace({
  children, treePane, treePaneId, narrow, active, panels,
}: {
  children: ReactNode
  treePane: ReactNode
  treePaneId: string
  narrow: boolean
  active: boolean
  panels: ReturnType<typeof useTreePanelVisibility>
}) {
  const { t } = useTranslation()
  const { treeVisible, transitioning, instant } = panels
  const { groupRef, overlay } = useFilePaneTransition(narrow, active && treeVisible && !transitioning)
  const split = !overlay && treeVisible && !transitioning
  const hidden = !treeVisible && !transitioning

  // The same tree and preview stay mounted across the container breakpoint.
  // Only the tree leaves the flex layout when it floats over the preview.
  return (
    <ResizablePanelGroup
      orientation="horizontal"
      elementRef={groupRef}
      data-file-panes={overlay ? "overlay" : "split"}
      style={{ "--tree-min": `${TREE_MIN_WIDTH}px` } as CSSProperties}
      className={cn(
        "@container/file-panes relative isolate min-h-0 flex-1",
        "[&>[data-file-tree-panel]]:z-10 [&>[data-file-preview-panel]]:justify-end",
        split && "[&>[data-file-tree-panel]]:min-w-(--tree-min)!",
        overlay && "[&>[data-file-tree-panel]]:absolute! [&>[data-file-tree-panel]]:inset-y-0 [&>[data-file-tree-panel]]:left-0 [&>[data-file-tree-panel]]:w-[min(280px,calc(100%_-_64px))]! [&>[data-file-preview-panel]]:flex-1!",
        overlay && hidden && "[&>[data-file-tree-panel]]:pointer-events-none"
      )}
      onLayoutChanged={(_layout, meta) => {
        if (meta.isUserInteraction) panels.markUserResize()
      }}
    >
      <ResizablePanel
        data-file-tree-panel=""
        panelRef={panels.treePanelRef}
        className={cn("flex! min-h-0! min-w-0!", transitioning ? "justify-end overflow-hidden!" : "overflow-visible!")}
        defaultSize="30%"
        minSize={split ? TREE_MIN_WIDTH : 0}
        maxSize={!overlay && hidden ? 0 : "100%"}
      >
        <div
          id={treePaneId}
          ref={panels.treePaneContentRef}
          data-file-tree-pane=""
          inert={!treeVisible}
          aria-hidden={!treeVisible}
          className={cn(
            "relative flex h-full min-w-0 flex-1 bg-card motion-reduce:transition-none",
            split && "after:pointer-events-none after:absolute after:inset-y-0 after:left-full after:w-px after:bg-border",
            overlay && !instant && "motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-drawer",
            hidden && "-translate-x-[calc(100%+1rem)]",
            !overlay && hidden && "invisible"
          )}
        >
          {treePane}
          <div
            aria-hidden="true"
            data-file-tree-shadow=""
            className={cn("pointer-events-none absolute inset-0 border-r shadow-lg transition-none", !overlay && "opacity-0")}
          />
        </div>
      </ResizablePanel>
      <ResizableHandle
        aria-label={t("fileBrowser.resizePanels")}
        disabled={!split}
        className={cn(split && "bg-transparent", (overlay || hidden) && "hidden")}
      />
      <ResizablePanel
        data-file-preview-panel=""
        minSize={overlay ? 0 : PREVIEW_MIN_WIDTH}
        className="file-preview-viewport relative isolate flex! min-h-0! max-w-none! min-w-0! overflow-hidden!"
      >
        {children}
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
