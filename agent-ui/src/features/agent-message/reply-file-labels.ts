import { fromMarkdown } from "mdast-util-from-markdown"
import { createContext } from "react"
import { visit } from "unist-util-visit"

import { fileNameFromPath, looksLikeFilePath, normalizeFilePath } from "@/lib/file-path"
import { remarkSandboxFileLinks, sandboxFilePath } from "./sandbox-markdown-links"

export const ReplyFileLabels = createContext<ReadonlyMap<string, string>>(new Map())

/** Streamdown renders separate Markdown blocks. Resolve collisions across the whole answer. */
export function replyFileLabels(markdown: string) {
  const result = new Map<string, string>()
  if (!markdown.includes("/") && !markdown.includes("\\")) return result
  const tree = fromMarkdown(markdown)
  remarkSandboxFileLinks()(tree)
  const paths = new Map<string, Set<string>>()
  visit(tree, ["inlineCode", "link", "linkReference"], node => {
    const path = node.type === "inlineCode" && looksLikeFilePath(node.value.trim())
      ? normalizeFilePath(node.value.trim())
      : sandboxFilePath(node.data?.hProperties?.url)
    if (!path) return
    const name = fileNameFromPath(path)
    const group = paths.get(name) ?? new Set<string>()
    group.add(path)
    paths.set(name, group)
  })
  for (const group of paths.values()) {
    if (group.size < 2) continue
    const parts = [...group].map(path => path.split("/"))
    for (let depth = 2; ; depth++) {
      const labels = parts.map(path => path.slice(-depth).join("/"))
      if (new Set(labels).size < labels.length) continue
      parts.forEach((path, index) => result.set(path.join("/"), labels[index]))
      break
    }
  }
  return result
}
