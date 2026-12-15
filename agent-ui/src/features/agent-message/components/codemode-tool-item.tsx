import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { ToolResult, type ToolResultStatus } from "@/components/agents/tool-result"
import { Skeleton } from "@/components/ui/skeleton"

import type { ModelInvocation, StreamBlock } from "../agent-message-data"
import { isToolRunning } from "../tool-activity"
import { ImageToolPreview } from "./image-tool-preview"
import { ToolOutputSection } from "./tool-output-section"
import { ToolIcon } from "./tool-icon"

type ToolBlock = Extract<StreamBlock, { type: "tool_use" }>

export function CodemodeToolItem({ block, current = false, children }: { block: ToolBlock; current?: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  const tool = block.tool
  const input = tool?.input ?? block.input
  const code = input && typeof input === "object" && "code" in input && typeof input.code === "string" ? input.code : undefined
  const status: ToolResultStatus = isToolRunning(tool) ? "running" : tool?.launchStatus === "interrupted" ? "cancelled" : tool?.ok === false ? "error" : "success"
  const calls = tool?.modelCalls ?? []
  const modelPaths = new Set(calls.flatMap((call) => call.artifacts?.map((artifact) => artifact.path) ?? []))
  const outputImages = tool?.artifacts?.filter((artifact) => !modelPaths.has(artifact.path)) ?? []
  return (
    <ToolResult tool={null} title="Codemode" icon={<ToolIcon kind="codemode" />} status={status}
      defaultOpen={false} collapseOnComplete={false} maxHeight={640} contentClassName="min-w-0 space-y-3">
      {code ? <ToolResult tool={null} title="JavaScript" icon={<ToolIcon kind="codemode" />} status={status} defaultOpen={false} copyText={code}>
        <StructuredResult value={code} raw />
      </ToolResult> : null}
      {children || calls.length > 0 ? (
        <div className="min-w-0 space-y-1 border-l border-border pl-[clamp(4px,2vw,12px)]">
          {children}
          {calls.map((call) => <ModelCallItem key={call.id} call={call} current={current && call === calls.at(-1)} />)}
        </div>
      ) : null}
      {outputImages.map((artifact) => <ImageToolPreview key={artifact.path} path={artifact.path} alt={t("agentMessage.generatedImage")} />)}
      {tool?.nestedCallsComplete === false ? <p className="text-xs text-muted-foreground">{t("toolCard.nestedHistoryLimited")}</p> : null}
      {tool?.structuredContent !== undefined ? <StructuredResult value={tool.structuredContent} /> : null}
      {tool?.output && <ToolOutputSection type="output" text={tool.output} failed={status === "error"} />}
    </ToolResult>
  )
}

function ModelCallItem({ call, current }: { call: ModelInvocation; current: boolean }) {
  const { t } = useTranslation()
  const status: ToolResultStatus = call.status === "completed" ? "success" : call.status === "failed" ? "error" : call.status === "aborted" ? "cancelled" : "running"
  const image = call.operation === "generateImages"
  return (
    <ToolResult tool={t(image ? "toolCard.imageModel" : "toolCard.classifierModel")} title={`${call.provider}/${call.model}`}
      icon={<ToolIcon kind={image ? "imageGen" : "classifier"} current={current} />}
      status={status} defaultOpen={false} collapseOnComplete={false} maxHeight={560} contentClassName="min-w-0 space-y-2"
      meta={call.durationMs !== undefined ? `${(call.durationMs / 1000).toFixed(1)}s` : undefined}>
      {status === "running" ? <Skeleton className="h-5 w-2/3 motion-reduce:animate-none" role="status"><span className="sr-only">{t("toolCard.running")}</span></Skeleton> : null}
      {call.error ? <p role="alert" className="whitespace-pre-wrap break-words text-sm text-destructive [overflow-wrap:anywhere]">{call.error}</p> : null}
      {call.result !== undefined ? <StructuredResult value={call.result} /> : null}
      {call.artifacts?.map((artifact) => <ImageToolPreview key={artifact.path} path={artifact.path} alt={t("agentMessage.generatedImage")} />)}
    </ToolResult>
  )
}

export function StructuredResult({ value, raw = false }: { value: unknown; raw?: boolean }) {
  if (!raw) return <ToolOutputSection type="structured" text={JSON.stringify(value, null, 2)} />
  return <pre className="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{String(value)}</pre>
}
