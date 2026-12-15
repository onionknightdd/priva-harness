import { Component, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { CodeBlock } from "@/components/agents/code-block"

type MermaidRenderBoundaryProps = {
  code: string
  children: ReactNode
}

export class MermaidRenderBoundary extends Component<MermaidRenderBoundaryProps, { failed: boolean; code: string }> {
  state = { failed: false, code: this.props.code }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  static getDerivedStateFromProps({ code }: MermaidRenderBoundaryProps, state: { code: string }) {
    return code === state.code ? null : { code, failed: false }
  }

  render() {
    return this.state.failed ? <MermaidSourceFallback code={this.props.code} retry={() => this.setState({ failed: false })} /> : this.props.children
  }
}

export function MermaidSourceFallback({ code, retry }: { code: string; retry: () => void }) {
  const { t } = useTranslation()
  return (
    <div data-slot="mermaid-render-error" className="my-4 space-y-2">
      <p role="status" className="text-sm text-muted-foreground">{t("common.mermaidLoadFailed")}</p>
      <Button variant="outline" size="sm" onClick={retry}>{t("richReply.retry")}</Button>
      <CodeBlock language="mermaid" code={code} />
    </div>
  )
}
