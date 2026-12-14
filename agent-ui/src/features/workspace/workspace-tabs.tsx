"use client"

import { lazy, Suspense, useMemo } from "react"
import { useTranslation } from "react-i18next"

import { ExpandableTabs } from "@/components/motion/expandable-tabs"

import { WorkspaceWhiteboardView } from "./views/workspace-whiteboard-view"
import { WorkspaceWorkflowView } from "./views/workspace-workflow-view"
import { WorkspaceFileView } from "./views/workspace-file-view"
import { WorkspaceMotionView } from "./views/workspace-motion-view"
import { WorkspaceComputerView } from "./views/workspace-computer-view"
import { WorkspacePlaceholderView } from "./views/workspace-placeholder-view"
import {
  WORKSPACE_MODULES,
  isWorkspaceModuleId,
  type WorkspaceModuleId,
} from "./workspace-modules"

const WorkspaceCreativityView = lazy(() => import("./views/workspace-creativity-view"))

function WorkspaceModuleContent({
  moduleId,
  onFileBrowserMinimumWidthChange,
}: {
  moduleId: WorkspaceModuleId
  onFileBrowserMinimumWidthChange?: (width: number) => void
}) {
  if (moduleId === "tasks") return <WorkspaceWorkflowView />
  if (moduleId === "whiteboard") return <WorkspaceWhiteboardView />
  if (moduleId === "creativity-3d") return <Suspense fallback={<div className="h-full animate-pulse bg-muted/40 motion-reduce:animate-none" />}><WorkspaceCreativityView /></Suspense>
  if (moduleId === "motion") return <WorkspaceMotionView />
  if (moduleId === "computer") return <WorkspaceComputerView />
  if (moduleId === "files") {
    return (
      <WorkspaceFileView
        onMinimumWidthChange={onFileBrowserMinimumWidthChange}
      />
    )
  }

  return <WorkspacePlaceholderView moduleId={moduleId} />
}

export function WorkspaceTabs({
  activeId,
  onActiveIdChange,
  onFileBrowserMinimumWidthChange,
  onMinimumWidthChange,
}: {
  activeId: WorkspaceModuleId
  onActiveIdChange: (id: WorkspaceModuleId) => void
  onFileBrowserMinimumWidthChange?: (width: number) => void
  onMinimumWidthChange?: (width: number) => void
}) {
  const { t } = useTranslation()

  // Stable item elements let React bail out of the kept-mounted file browser
  // when only the active tab (or the shell around it) changes.
  const items = useMemo(
    () =>
      WORKSPACE_MODULES.map((module) => {
        const Icon = module.icon
        const label = t(module.labelKey)

        return {
          id: module.id,
          disabled: module.disabled,
          keepMounted: module.id === "files" || module.id === "motion" || module.id === "creativity-3d",
          label: module.disabled ? `${label} (${t("common.comingSoon")})` : label,
          icon: <Icon aria-hidden="true" />,
          content: (
            <div className="flex h-full min-h-0 flex-col overflow-hidden">
              <WorkspaceModuleContent
                moduleId={module.id}
                onFileBrowserMinimumWidthChange={
                  onFileBrowserMinimumWidthChange
                }
              />
            </div>
          ),
        }
      }),
    [onFileBrowserMinimumWidthChange, t]
  )

  return (
    <ExpandableTabs
      items={items}
      value={activeId}
      ariaLabel={t("workspace.tabs.listLabel")}
      onMinimumWidthChange={onMinimumWidthChange}
      onValueChange={(id) => {
        if (id && isWorkspaceModuleId(id)) {
          onActiveIdChange(id)
        }
      }}
      className="h-full"
    />
  )
}
