import type { ToolCard } from "./agent-message-data"

const IMAGE_PATH = /\.(png|jpe?g|gif|webp|bmp|svg)$/i

type ReadImage = { kind: "image"; src: string }
type ReadText = { kind: "text"; content: string; startLine: number }

// Grouping, the thumbnail and its info panel share one potentially large payload.
// Release it with the tool and invalidate it if a stream replaces its output.
const imageCache = new WeakMap<ToolCard, { output: string; view: ReadImage }>()

export function isImageFilePath(path: string | undefined): boolean {
  if (path === undefined) {
    return false
  }
  const trimmed = path.trim()
  if (trimmed === "") {
    return false
  }
  return IMAGE_PATH.test(trimmed)
}

export function fileReadView(tool: ToolCard | undefined): ReadText | ReadImage | undefined {
  if (!tool?.output) return undefined
  const output = tool.output
  const cached = imageCache.get(tool)
  if (cached?.output === output) return cached.view
  if (cached) imageCache.delete(tool)
  const trimmed = output.trim()
  if (trimmed === "") {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      if (record["$read"] === "text" && typeof record.content === "string") {
        return {
          kind: "text",
          content: record.content,
          startLine:
            typeof record.startLine === "number" &&
            Number.isFinite(record.startLine)
              ? record.startLine
              : 1,
        }
      }
      if (record["$read"] === "image" && typeof record.b64 === "string") {
        if (record.b64 === "") {
          return undefined
        }
        const mime = typeof record.mime === "string" ? record.mime : "image/png"
        const view: ReadImage = { kind: "image", src: `data:${mime};base64,${record.b64}` }
        imageCache.set(tool, { output, view })
        return view
      }
    }
  } catch {
    // Older sessions stored Read output as plain text.
  }
  return { kind: "text", content: output, startLine: 1 }
}
