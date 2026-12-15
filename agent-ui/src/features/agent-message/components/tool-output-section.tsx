import { useTranslation } from "react-i18next"
import { ToolResultActions } from "@/components/agents/tool-result"
import { cn } from "@/lib/utils"

const labels = {
  input: ["toolCard.input", "richReply.copyInput"],
  structured: ["toolCard.structuredResult", "richReply.copyStructured"],
  output: ["toolCard.output", "toolCard.copyOutput"],
}

export function ToolOutputSection({ type, text, failed = false }: {
  type: keyof typeof labels
  text: string
  failed?: boolean
}) {
  const { t } = useTranslation()
  const [heading, copy] = labels[type]
  return <dl className="group/section min-w-0">
    <dt className="flex items-center gap-1 text-xs text-muted-foreground">
      {t(heading)}
      <ToolResultActions copyText={text} copyLabel={t(copy)}
        className="opacity-0 transition-opacity duration-150 group-hover/section:opacity-100 focus-within:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100" />
    </dt>
    <dd><pre role={failed ? "alert" : undefined}
      className={cn("font-mono text-[13px] leading-5 whitespace-pre-wrap wrap-anywhere", failed ? "text-destructive" : "text-foreground")}>
      {text}
    </pre></dd>
  </dl>
}
