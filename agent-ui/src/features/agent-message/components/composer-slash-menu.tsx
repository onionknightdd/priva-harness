import * as React from "react"
import { useTranslation } from "react-i18next"

import type { SlashCommand } from "@/lib/api/slash-commands"

import {
  groupSlashCommands,
  slashKindLabelKey,
  slashOriginLabelKey,
} from "../composer-slash-command"
import {
  ComposerSuggestMenu,
  type ComposerSuggestGroup,
} from "./composer-suggest-menu"

export function ComposerSlashMenu({
  open,
  menuId,
  commands,
  highlightedIndex,
  anchorRef,
  inputRef,
  onOpenChange,
  onHighlight,
  onSelect,
}: {
  open: boolean
  menuId: string
  commands: readonly SlashCommand[]
  highlightedIndex: number
  anchorRef: React.RefObject<HTMLElement | null>
  inputRef: React.RefObject<HTMLElement | null>
  onOpenChange: (open: boolean) => void
  onHighlight: (index: number) => void
  onSelect: (command: SlashCommand) => void
}) {
  const { t } = useTranslation()
  const grouped = React.useMemo(
    () => groupSlashCommands(commands),
    [commands]
  )
  const groups = React.useMemo((): ComposerSuggestGroup[] => {
    return grouped.map((group) => ({
      id: group.kind,
      label: t(slashKindLabelKey(group.kind)),
      items: group.commands.map((command) => ({
        id: `${command.kind}:${command.name}`,
        content: (
          <>
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span className="shrink-0">{command.name}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {command.description}
              </span>
            </span>
            <span className="text-muted-foreground ml-auto text-xs tracking-normal normal-case">
              {t(slashOriginLabelKey(command.origin))}
            </span>
          </>
        ),
      })),
    }))
  }, [grouped, t])

  return (
    <ComposerSuggestMenu
      open={open}
      menuId={menuId}
      label={t("agentMessage.slashMenuLabel")}
      empty={t("agentMessage.slashEmpty")}
      groups={groups}
      highlightedIndex={highlightedIndex}
      anchorRef={anchorRef}
      inputRef={inputRef}
      onOpenChange={onOpenChange}
      onHighlight={onHighlight}
      onSelect={(index) => {
        const selected = grouped.flatMap((group) => group.commands)[index]
        if (selected) {
          onSelect(selected)
        }
      }}
    />
  )
}
