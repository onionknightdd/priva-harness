"use client"

import { lazy, Suspense, useMemo } from "react"
import { useTranslation } from "react-i18next"

import { useSidebar } from "@/components/ui/sidebar"
import { DraftBadge } from "@/features/drafts/drafts"
import { useDraftTotal, useFileScope } from "@/features/drafts/draft-context"
import { UNSCOPED } from "@/features/drafts/draft-store"
import { useOptionalWorkspaceFiles } from "./workspace-files-context"
import { ExpandableTabs } from "@/components/motion/expandable-tabs"

import { WorkspaceWhiteboardView } from "./views/workspace-whiteboard-view"
import { WorkspaceWorkflowView } from "./views/workspace-workflow-view"
import { WorkspaceFileView } from "./views/workspace-file-view"
import { WorkspaceMotionView } from "./views/workspace-motion-view"
import { WorkspaceApplicationControlView } from "./views/workspace-application-control-view"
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
}: {
  moduleId: WorkspaceModuleId
}) {
  if (moduleId === "tasks") return <WorkspaceWorkflowView />
  if (moduleId === "whiteboard") return <WorkspaceWhiteboardView />
  if (moduleId === "creativity-3d") return <Suspense fallback={<div className="h-full animate-pulse bg-muted/40 motion-reduce:animate-none" />}><WorkspaceCreativityView /></Suspense>
  if (moduleId === "motion") return <WorkspaceMotionView />
  if (moduleId === "application-control") return <WorkspaceApplicationControlView />
  if (moduleId === "computer") return <WorkspaceComputerView />
  if (moduleId === "files") return <WorkspaceFileView />

  return <WorkspacePlaceholderView moduleId={moduleId} />
}

function FilesBadge() {
  const scope = useFileScope()
  const count = useDraftTotal(scope)
  const files = useOptionalWorkspaceFiles()
  const { isMobile, openMobile, open } = useSidebar()
  const visible = (isMobile ? openMobile : open) && (scope === UNSCOPED || files?.viewingDrafts)
  if (!visible || !count) return null
  return <DraftBadge count={count} scope={scope} className="mt-0.5 -mr-1 ml-1 self-start" />
}

export function WorkspaceTabs({
  activeId,
  onActiveIdChange,
  onMinimumWidthChange,
}: {
  activeId: WorkspaceModuleId
  onActiveIdChange: (id: WorkspaceModuleId) => void
  onMinimumWidthChange?: (width: number) => void
}) {
  const { t } = useTranslation()
  const files = useOptionalWorkspaceFiles()
  const hasDrafts = useDraftTotal(useFileScope()) > 0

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
          badge: module.id === "files" ? <FilesBadge /> : null,
          content: (
            <div className="flex h-full min-h-0 flex-col overflow-hidden">
              <WorkspaceModuleContent moduleId={module.id} />
            </div>
          ),
        }
      }),
    [t]
  )

  return (
    <ExpandableTabs
      items={items}
      value={activeId}
      ariaLabel={t("workspace.tabs.listLabel")}
      onMinimumWidthChange={onMinimumWidthChange}
      onReselect={id => {
        if (id === "files" && files && hasDrafts) {
          files.resumeDrafts()
        }
      }}
      onValueChange={(id) => {
        if (id && isWorkspaceModuleId(id)) {
          onActiveIdChange(id)
        }
      }}
      className="h-full"
      classNames={{ bar: "max-md:mr-12 max-md:w-auto max-md:overflow-x-auto max-md:overscroll-x-contain max-md:pr-1.5 max-md:[scrollbar-width:none]" }}
    />
  )
}
