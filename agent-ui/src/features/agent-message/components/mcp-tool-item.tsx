import { ToolResult } from "@/components/agents/tool-result"

import type { StreamBlock } from "../agent-message-data"
import { mcpToolInputText, mcpToolTitle, type McpToolName } from "../mcp-tool-data"
import { isToolRunning } from "../tool-activity"
import { toolIconKind } from "../tool-icon-kind"
import { ToolOutputSection } from "./tool-output-section"
import { ToolIcon } from "./tool-icon"

export function McpToolItem({
  block,
  name,
  onOpenChange,
}: {
  block: Extract<StreamBlock, { type: "tool_use" }>
  name: McpToolName
  onOpenChange?: (open: boolean) => void
}) {
  const tool = block.tool
  const status = tool?.backgroundTask?.status === "failed" ? "error"
    : isToolRunning(tool) ? "running" : tool?.ok === false ? "error" : "success"
  const input = mcpToolInputText(block)
  const title = mcpToolTitle(block, name, input)
  const output = tool?.output
  const structured = tool?.structuredContent === undefined ? undefined : JSON.stringify(tool.structuredContent, null, 2)
  const sections = [input, structured, output].filter(Boolean)

  return (
    <ToolResult
      tool={null}
      title={title}
      icon={<ToolIcon kind={toolIconKind(name)} />}
      onOpenChange={onOpenChange}
      status={status}
      copyText={sections.length > 1 ? sections.join("\n\n") : undefined}
      defaultOpen={false}
    >
      {sections.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-2">
          {input && <ToolOutputSection type="input" text={input} />}
          {structured && <ToolOutputSection type="structured" text={structured} />}
          {output && <ToolOutputSection type="output" text={output} failed={status === "error"} />}
        </div>
      ) : null}
    </ToolResult>
  )
}
