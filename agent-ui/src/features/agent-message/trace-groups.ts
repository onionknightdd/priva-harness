import type { NestedInboxMessage, StreamBlock } from "./agent-message-data"
import { isAgentTool } from "./agent-tool-data"
import { isCanvasTool } from "./canvas-html"
import { codemodeParent } from "./codemode-tool-data"
import { fileReadView, isImageFilePath } from "./file-read-view"
import { imageToolInput, imageToolString } from "./image-tool-data"
import { isImageEditTool, isImageGenTool, isImageReadTool } from "./image-tools"
import { isQuestionTool } from "./interaction-data"
import { isMotionPreview } from "./motion-tools"
import { isTaskBoardTool } from "./task-plan"
import { isReadTool, isStructuredOutputTool } from "./tool-activity"
import { isVisualizeTool } from "./visualize-jsx"
import { whiteboardToolKind } from "./whiteboard-tools"
import { isWorkflowTool } from "./workflow-data"

export type TraceTool = Extract<StreamBlock, { type: "tool_use" }>
export type TraceGroup = { kind: "tools" | "images"; tools: TraceTool[] }
type TraceEntry =
  | TraceGroup
  | { kind: "item"; block: StreamBlock }
  | { kind: "delivery"; item: NestedInboxMessage; key: string }

export function traceFilePath(block: TraceTool) {
  const input = imageToolInput(block)
  return imageToolString(input, "file_path") || imageToolString(input, "path")
}

function groupKind(block: TraceTool): TraceGroup["kind"] | undefined {
  const name = block.name.trim().toLowerCase()
  if (name === "skill" || name === "codemode" || isAgentTool(name) || isWorkflowTool(name) ||
    isQuestionTool(name) || block.tool?.backgroundTask || isCanvasTool(name) || whiteboardToolKind(name) ||
    isMotionPreview(name) || isVisualizeTool(name) || isImageGenTool(name) || isImageEditTool(name)) return
  if (isImageReadTool(name)) return "images"
  if (isReadTool(name)) {
    if (isImageFilePath(traceFilePath(block))) return "images"
    const output = block.tool?.output
    if (output?.includes('"$read"') && fileReadView(block.tool)?.kind === "image") return "images"
  }
  return "tools"
}

/** One pass over visible items. A singleton keeps the first call's identity as its group grows. */
export function groupTraceBlocks(blocks: readonly StreamBlock[], inbox: readonly NestedInboxMessage[] = []): TraceEntry[] {
  const entries: TraceEntry[] = []
  const deliveries = new Map<number, NestedInboxMessage[]>()
  for (const item of inbox) {
    const at = Math.min(item.afterBlockCount ?? blocks.length, blocks.length)
    const pending = deliveries.get(at) ?? []
    pending.push(item)
    deliveries.set(at, pending)
  }
  for (let index = 0; index <= blocks.length; index++) {
    deliveries.get(index)?.forEach((item, i) => {
      entries.push({ kind: "delivery", item, key: item.deliveryId ?? `message-${index}-${i}` })
    })
    const block = blocks[index]
    if (!block || block.type === "unknown") continue
    if ((block.type === "thinking" || block.type === "text") && !block.text.trim()) continue
    if (block.type === "tool_use") {
      if (isStructuredOutputTool(block.name) || isTaskBoardTool(block.name) || codemodeParent(block, blocks)) continue
      const kind = groupKind(block)
      if (kind) {
        const last = entries.at(-1)
        if (last?.kind === kind) last.tools.push(block)
        else entries.push({ kind, tools: [block] })
        continue
      }
    }
    entries.push({ kind: "item", block })
  }
  return entries
}
