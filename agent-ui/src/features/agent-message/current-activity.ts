import type { AgentThreadMessage, StreamBlock } from "./agent-message-data"
import { isCanvasTool } from "./canvas-html"
import { commandActivity } from "./command-activity"
import { isImageEditTool, isImageGenTool, isImageReadTool } from "./image-tools"
import { externalMcpToolName } from "./mcp-tool-data"
import { isTaskBoardTool } from "./task-plan"
import { isStructuredOutputTool, isToolRunning } from "./tool-activity"
import { toolIconKind } from "./tool-icon-kind"
import { isVisualizeTool } from "./visualize-jsx"
import { whiteboardToolKind } from "./whiteboard-tools"

type Call = Extract<StreamBlock, { type: "tool_use" }>

function commandOf(block: Call) {
  const input = block.tool?.input ?? block.input
  if (typeof input === "string") return input
  return input && typeof input === "object" && "command" in input && typeof input.command === "string"
    ? input.command : ""
}

export function toolActivity(block: Call) {
  const name = block.name.trim().toLowerCase()
  if (isImageReadTool(name)) return "imageRead"
  if (isImageGenTool(name)) return "imageGen"
  if (isImageEditTool(name)) return "imageEdit"
  if (isCanvasTool(name)) return "canvas"
  if (isVisualizeTool(name)) return "visualize"
  const board = whiteboardToolKind(name)
  if (board) return board === "read" ? "boardRead" : "boardWrite"
  switch (name.replace(/^mcp__(?:openmotion|creativity_3d)__/, "")) {
    case "openmotion_edit_project": return "videoEdit"
    case "openmotion_open_preview": return "videoPreview"
    case "openmotion_export_request": return "videoExport"
    case "creativity_3d_inspect_scene": return "inspect3d"
    case "creativity_3d_render_scene": return "render3d"
    case "creativity_3d_export_asset": return "export3d"
    case "skill": return "skill"
    case "agent": case "task": return "agent"
    case "workflow": return "workflow"
    case "websearch": case "web_search": return "webSearch"
    case "webfetch": case "web_fetch": return "webRead"
    case "glob": case "find": return "find"
  }
  const mcp = externalMcpToolName(name)
  const kind = toolIconKind(mcp ?? name)
  switch (kind) {
    case "desktop": case "browser": case "read": case "edit": case "write": case "list": case "search": return kind
    case "bash": return mcp || name === "node_repl" ? "script" : commandActivity(commandOf(block))
    default: return mcp ? "external" : "working"
  }
}

export function currentActivity(message: AgentThreadMessage) {
  if (message.stopping) return { action: "stopping" } as const
  const blocks = message.blocks ?? []
  const last = blocks.at(-1)
  if (message.compact?.phase === "compacting" || (last?.type === "compact" && last.compact.phase === "compacting")) {
    return { action: "compacting" } as const
  }

  let first: ReturnType<typeof toolActivity> | undefined
  let count = 0
  let mixed = false
  for (const block of blocks) {
    if (block.type !== "tool_use" || block.tool?.parentToolCallId || block.tool?.backgroundTask ||
      block.tool?.launchStatus === "async_launched" || !isToolRunning(block.tool) ||
      isTaskBoardTool(block.name) || isStructuredOutputTool(block.name)) continue
    const action = toolActivity(block)
    first ??= action
    if (first !== action) mixed = true
    count++
  }
  if (mixed) return { action: "parallel", count } as const
  if (first) return { action: first } as const
  if (last?.type === "thinking" && last.text && last.durationMs === undefined) return { action: "thinking" } as const
  if (last?.type === "text" && last.text) return { action: "reply" } as const
  const inForeground = (id: string) => !blocks.some((block) => block.type === "tool_use" && block.id === id &&
    (block.tool?.backgroundTask || block.tool?.launchStatus === "async_launched"))
  if (message.workflows?.some((item) => item.status === "running" && inForeground(item.workflowToolUseId))) {
    return { action: "workflow" } as const
  }
  if (message.nestedAgents?.some((item) => item.status === "running" && inForeground(item.parentToolUseId))) {
    return { action: "agent" } as const
  }
  return { action: "working" } as const
}
