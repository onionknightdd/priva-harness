import { createContext, useContext, type ComponentProps, type ReactNode } from "react"
import { cjk } from "@streamdown/cjk"
import { code } from "@streamdown/code"
import { math } from "@streamdown/math"
import { mermaid } from "@streamdown/mermaid"
import { defaultRemarkPlugins, Streamdown } from "streamdown"

import { streamdownLinkSafety } from "@/components/ai-elements/streamdown-link-safety"
import { streamdownMarkdownComponents } from "@/components/ai-elements/streamdown-markdown-components"
import { StreamdownMarkdownCode } from "@/components/ai-elements/streamdown-markdown-code"
import {
  relativeMarkdownLink,
  remarkRelativeFileLinks,
  type ResolveMarkdownRelativeLink,
} from "./relative-markdown-links"

const markdownPlugins = { cjk, code, math, mermaid }
const fileRemarkPlugins = [...Object.values(defaultRemarkPlugins), remarkRelativeFileLinks]
const fileAllowedTags = { "relative-link": ["target", "title"] }
const RelativeMarkdownLinkContext = createContext<ResolveMarkdownRelativeLink | null>(null)

function FileMarkdownCode(props: ComponentProps<typeof StreamdownMarkdownCode>) {
  return <StreamdownMarkdownCode {...props} deferHighlight />
}

function RelativeMarkdownLink({ target, title, children }: Record<string, unknown>) {
  const resolveRelativeLink = useContext(RelativeMarkdownLinkContext)
  // allowedTags also permits raw HTML, so validate at the renderer boundary.
  const safeTarget = relativeMarkdownLink(target)
  const hint = typeof title === "string" && title.trim() !== "" ? title : safeTarget ?? undefined
  const resolved = safeTarget && resolveRelativeLink ? resolveRelativeLink(safeTarget) : null

  if (resolved) {
    return (
      <button
        type="button"
        title={resolved.label ?? hint}
        data-relative-link={safeTarget ?? undefined}
        className="wrap-anywhere inline cursor-pointer appearance-none rounded-sm text-left font-medium text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={resolved.onNavigate}
      >
        {children as ReactNode}
      </button>
    )
  }

  return (
    <span title={hint} data-relative-link={safeTarget ?? undefined} className="wrap-anywhere">
      {children as ReactNode}
    </span>
  )
}

const fileMarkdownComponents = {
  ...streamdownMarkdownComponents,
  code: FileMarkdownCode,
  "relative-link": RelativeMarkdownLink,
}

export function MarkdownRenderer({
  content,
  resolveRelativeLink,
}: {
  content: string
  resolveRelativeLink?: ResolveMarkdownRelativeLink
}) {
  return (
    <RelativeMarkdownLinkContext.Provider value={resolveRelativeLink ?? null}>
      <article className="mx-auto w-full min-w-0 max-w-3xl p-5 text-sm leading-7 sm:p-8">
        <Streamdown
          mode="static"
          parseIncompleteMarkdown={false}
          className="size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
          // @streamdown/code types Shiki 3; this app already uses Shiki 4.
          plugins={markdownPlugins as ComponentProps<typeof Streamdown>["plugins"]}
          remarkPlugins={fileRemarkPlugins}
          allowedTags={fileAllowedTags}
          components={fileMarkdownComponents}
          linkSafety={streamdownLinkSafety}
        >
          {content}
        </Streamdown>
      </article>
    </RelativeMarkdownLinkContext.Provider>
  )
}
