import { useTranslation } from "react-i18next"

import { ToolResult } from "@/components/agents/tool-result"
import { cn } from "@/lib/utils"

import type { StreamBlock } from "../agent-message-data"
import { mcpToolInputText, mcpToolTitle, type McpToolName } from "../mcp-tool-data"
import { isToolRunning } from "../tool-activity"
import { toolIconKind } from "../tool-icon-kind"
import { StructuredResult } from "./codemode-tool-item"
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
  const { t } = useTranslation()
  const tool = block.tool
  const status = tool?.backgroundTask?.status === "failed" ? "error"
    : isToolRunning(tool) ? "running" : tool?.ok === false ? "error" : "success"
  const input = mcpToolInputText(block)
  const title = mcpToolTitle(block, name, input)
  const output = tool?.output
  const copyText = [input, output].filter((text) => text !== undefined && text !== "").join("\n\n")

  return (
    <ToolResult
      tool={null}
      title={title}
      icon={<ToolIcon kind={toolIconKind(name)} />}
      onOpenChange={onOpenChange}
      status={status}
      defaultOpen={false}
      copyText={copyText || undefined}
    >
      {input !== undefined || output || tool?.structuredContent !== undefined ? (
        <dl className="flex min-w-0 flex-col gap-3">
          {input !== undefined ? (
            <div>
              <dt className="mb-1 text-xs text-muted-foreground">{t("toolCard.input")}</dt>
              <dd><pre className="whitespace-pre-wrap break-words font-mono text-sm text-muted-foreground [overflow-wrap:anywhere]">{input}</pre></dd>
            </div>
          ) : null}
          {tool?.structuredContent !== undefined ? <div><dt className="mb-1 text-xs text-muted-foreground">{t("toolCard.structuredResult")}</dt><dd><StructuredResult value={tool.structuredContent} /></dd></div> : null}
          {output ? (
            <div>
              <dt className="mb-1 text-xs text-muted-foreground">{t("toolCard.output")}</dt>
              <dd><pre className={cn(
                "whitespace-pre-wrap break-words font-mono text-sm [overflow-wrap:anywhere]",
                status === "error" ? "text-destructive" : "text-muted-foreground"
              )} role={status === "error" ? "alert" : undefined}>{output}</pre></dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </ToolResult>
  )
}
