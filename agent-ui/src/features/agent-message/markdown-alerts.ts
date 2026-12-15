import type { Root } from "mdast"
import { visit } from "unist-util-visit"

export function remarkAlerts() {
  return (tree: Root) => {
    visit(tree, "blockquote", node => {
      const paragraph = node.children[0]
      if (paragraph?.type !== "paragraph") return
      const first = paragraph.children[0]
      if (first?.type !== "text") return
      const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i.exec(first.value)
      if (!match) return
      first.value = first.value.slice(match[0].length)
      node.data = { ...node.data, hName: "reply-alert", hProperties: { kind: match[1].toLowerCase() } }
    })
  }
}
