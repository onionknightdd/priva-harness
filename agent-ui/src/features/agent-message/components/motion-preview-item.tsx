import { useCreativity } from "@/features/creativity-3d/context"
import { CreativityIcon } from "@/features/creativity-3d/creativity-icon"
import { designTarget } from "@/features/creativity-3d/api"
import { FilmIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { useActiveSession } from "@/features/chat-session"
import { useWorkspaceMotion } from "@/features/workspace/workspace-motion-context"
import type { StreamBlock } from "../agent-message-data"
import { motionProjectId } from "../motion-tools"

export function MotionPreviewItem({ block }: { block: Extract<StreamBlock, { type: "tool_use" }> }) {
  const { t } = useTranslation()
  const { runSessionId } = useActiveSession()
  const motion = useWorkspaceMotion()
  const project = motionProjectId(block.tool?.input ?? block.input) ?? motionProjectId(block.tool?.output)
  return <Button variant="outline" size="sm" disabled={!project || !runSessionId || !motion}
    onClick={() => project && runSessionId && motion?.open(project, runSessionId)}>
    <FilmIcon />{t("workspace.motion.open")}
  </Button>
}

export function DesignPreviewItem({ block }: { block: Extract<StreamBlock, { type: "tool_use" }> }) {
  const { t } = useTranslation()
  const { runSessionId } = useActiveSession()
  const design = useCreativity()
  const target = designTarget(block.tool?.input ?? block.input) ?? designTarget(block.tool?.output)
  return <Button variant="outline" size="sm" disabled={!target || !runSessionId || !design}
    onClick={() => target && runSessionId && design?.open({ ...target, sessionId: runSessionId })}>
    <CreativityIcon />{t("creativity.openProject")}
  </Button>
}
