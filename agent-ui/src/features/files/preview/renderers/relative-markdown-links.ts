import type { Root } from "mdast"
import { visit } from "unist-util-visit"

import { normalizeFilePath, parentDirectory, resolveAgainstCwd } from "@/lib/file-path"

const CONTROL_CHARACTER = /\p{Cc}/u

export interface MarkdownRelativeLinkResolution {
  readonly label?: string
  readonly onNavigate: () => void
}

export type ResolveMarkdownRelativeLink = (target: string) => MarkdownRelativeLinkResolution | null

export function relativeMarkdownLink(url: unknown): string | null {
  if (typeof url !== "string" || CONTROL_CHARACTER.test(url)) return null
  const trimmed = url.trim()
  if (trimmed === "") return null
  if (trimmed.startsWith("#") || trimmed.startsWith("?")) return null
  if (trimmed.startsWith("//") || trimmed.startsWith("\\") || trimmed.startsWith("/\\")) return null

  const firstDelimiter = trimmed.search(/[/?#]/u)
  const head = firstDelimiter === -1 ? trimmed : trimmed.slice(0, firstDelimiter)
  // Leave any URL scheme (http:, https:, mailto:, javascript:, data:, file:, ...) to Streamdown's normal link handling and rehype-harden.
  if (head.includes(":")) return null

  return trimmed
}

export function resolveRelativeMarkdownPath(currentFilePath: string, target: string): string | null {
  const safeTarget = relativeMarkdownLink(target)
  if (!safeTarget) return null
  const rawPath = safeTarget.split(/[?#]/u, 1)[0] ?? ""
  if (rawPath === "") return null

  let decoded: string
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    decoded = rawPath
  }
  if (CONTROL_CHARACTER.test(decoded)) return null
  if (decoded.startsWith("//") || decoded.startsWith("\\\\") || decoded.startsWith("/\\")) return null
  if (decoded.startsWith("/")) return normalizeFilePath(decoded)

  const baseDir = parentDirectory(currentFilePath)
  if (!baseDir) return null
  return resolveAgainstCwd(decoded, baseDir)
}

export function remarkRelativeFileLinks() {
  return (tree: Root) => {
    const definitions = new Map<string, string>()
    visit(tree, "definition", (node) => {
      const id = node.identifier.toUpperCase()
      if (!definitions.has(id)) definitions.set(id, node.url)
    })

    visit(tree, ["link", "linkReference"], (node) => {
      if (node.type !== "link" && node.type !== "linkReference") return
      const url = node.type === "link" ? node.url : definitions.get(node.identifier.toUpperCase())
      const target = relativeMarkdownLink(url)
      if (!target) return

      // Hand relative file links to our safe renderer before rehype-harden marks bare relative paths as [blocked].
      node.data = {
        ...node.data,
        hName: "relative-link",
        hProperties: { target },
      }
    })
  }
}
