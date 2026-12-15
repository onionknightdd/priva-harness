import { useCreativity } from "@/features/creativity-3d/context"
import { designTarget } from "@/features/creativity-3d/api"
import { ArrowUpRight, FilmIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { useActiveSession } from "@/features/chat-session"
import { useWorkspaceMotion } from "@/features/workspace/workspace-motion-context"
import type { StreamBlock } from "../agent-message-data"
import { motionProjectId } from "../motion-tools"
import { ToolIcon } from "./tool-icon"

export function MotionPreviewItem({ block }: { block: Extract<StreamBlock, { type: "tool_use" }> }) {
  const { t } = useTranslation()
  const { runSessionId } = useActiveSession()
  const motion = useWorkspaceMotion()
  const project = motionProjectId(block.tool?.input ?? block.input) ?? motionProjectId(block.tool?.output)
  return <Button variant="outline" size="sm" className="max-w-full gap-1.5 shadow-none" title={t("agentMessage.workflowUI.openInWorkspace")} disabled={!project || !runSessionId || !motion}
    onClick={() => project && runSessionId && motion?.open(project, runSessionId)}>
    <FilmIcon /><span className="truncate">{t("workspace.motion.open")}</span><ArrowUpRight />
  </Button>
}

export function DesignPreviewItem({ block }: { block: Extract<StreamBlock, { type: "tool_use" }> }) {
  const { t } = useTranslation()
  const { runSessionId } = useActiveSession()
  const design = useCreativity()
  const target = designTarget(block.tool?.input ?? block.input) ?? designTarget(block.tool?.output)
  return <Button variant="outline" size="sm" className="max-w-full gap-1.5 shadow-none" title={t("agentMessage.workflowUI.openInWorkspace")} disabled={!target || !runSessionId || !design}
    onClick={() => target && runSessionId && design?.open({ ...target, sessionId: runSessionId })}>
    <ToolIcon kind="creativity" /><span className="truncate">{t("creativity.openProject")}</span><ArrowUpRight />
  </Button>
}
