"use client"

import { useTranslation } from "react-i18next"

import { DraftTokens } from "@/features/drafts/drafts"
import { useDraftCounts, useFileScope } from "@/features/drafts/draft-context"
import { UNSCOPED } from "@/features/drafts/draft-store"
import { useOptionalWorkspaceFiles } from "./workspace-files-context"
import { useSidebar } from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"

import { WORKSPACE_MODULES, type WorkspaceModuleId } from "./workspace-modules"
import { TooltipHint } from "@/components/ui/tooltip"

export function WorkspaceHome({
  onAction,
}: {
  onAction: (actionId: WorkspaceModuleId) => void
}) {
  const scope = useFileScope()
  const files = useOptionalWorkspaceFiles()
  const counts = useDraftCounts(scope)
  const { isMobile, openMobile, open } = useSidebar()
  const showDrafts = scope === UNSCOPED && (isMobile ? openMobile : open)
  const { t } = useTranslation()

  return (
    <div className="flex w-full max-w-sm flex-col gap-1 p-4">
      {WORKSPACE_MODULES.map((module) => {
        const Icon = module.icon
        const label = t(module.labelKey)
        const tooltip = module.disabled ? `${label} (${t("common.comingSoon")})` : label

        return (
          <TooltipHint key={module.id} content={tooltip}>
            <Button
              key={module.id}
              type="button"
              variant="ghost"
              data-workspace-action={module.id}
              aria-label={tooltip}
              disabled={module.disabled}
              className="h-14 w-full justify-start gap-3 px-3 text-left font-normal"
              onClick={module.disabled ? undefined : () => {
                if (module.id === "files" && files && (counts.edits || counts.notes)) files.resumeDrafts()
                else onAction(module.id)
              }}
            >
              <Icon className="size-5" strokeWidth={1} aria-hidden="true" />
              <span className={module.id === "files" ? "shrink-0" : "min-w-0 truncate"}>{label}</span>
              {module.id === "files" && showDrafts && <DraftTokens {...counts} className="ml-auto justify-end" />}
              {module.disabled && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  ({t("common.comingSoon")})
                </span>
              )}
            </Button>
          </TooltipHint>
        )
      })}
    </div>
  )
}
