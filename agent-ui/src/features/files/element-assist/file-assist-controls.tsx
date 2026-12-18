import { BotMessageSquareIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { TooltipHint } from "@/components/ui/tooltip"
import { AnnotationBar } from "@/features/annotations/annotation-bar"
import { fileAnnotationLabel } from "@/features/agent-message/file-annotation"
import { useFileAssist } from "./file-assist-provider"

export function FileAssistToggle() {
  const { t } = useTranslation()
  const assist = useFileAssist()
  if (!assist?.native) return null
  return <TooltipHint content={t("filePreview.edit")}>
    <Button type="button" variant={assist.enabled ? "secondary" : "ghost"} size="icon-sm"
      aria-label={t("filePreview.edit")} aria-pressed={assist.enabled} onClick={assist.enabled ? assist.stop : assist.start}>
      <BotMessageSquareIcon />
    </Button>
  </TooltipHint>
}

export function FileAssistControls({ onExit }: { onExit: () => void }) {
  const assist = useFileAssist()
  if (!assist?.enabled) return null
  return <AnnotationBar key={assist.activeFile?.id} view={assist.view} readOnly={assist.mismatch} busy={assist.sending} error={assist.error}
    className={assist.activeFile?.renderKind === "spreadsheet" ? "bottom-14" : undefined}
    items={assist.items.map(({ annotation, question, unfinished }) => ({
      finish: unfinished ? () => assist.finish(annotation.selectionId) : undefined,
      id: annotation.selectionId, index: annotation.index, question, label: fileAnnotationLabel(annotation),
    }))}
    onEdit={assist.edit} onClear={assist.clear} onRemove={assist.remove}
    onClose={assist.native ? assist.stop : onExit} onAdd={assist.send} />
}
