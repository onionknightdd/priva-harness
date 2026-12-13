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
