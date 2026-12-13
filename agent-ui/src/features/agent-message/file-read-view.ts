import type { ToolCard } from "./agent-message-data"

const IMAGE_PATH = /\.(png|jpe?g|gif|webp|bmp|svg)$/i

type ReadImage = { kind: "image"; src: string }
type ReadText = { kind: "text"; content: string; startLine: number }

type ReadView = ReadText | ReadImage
type ReadResult = { output: string; kind?: ReadView["kind"]; view?: ReadView }

// Keep the classification with the tool, and decode text only when its body mounts.
const readCache = new WeakMap<ToolCard, ReadResult>()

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

function readResult(tool: ToolCard | undefined): ReadResult | undefined {
  if (!tool) return undefined
  const output = tool.output ?? ""
  const cached = readCache.get(tool)
  if (cached?.output === output) return cached

  const result: ReadResult = { output }
  const trimmed = output.trimStart()
  // The Runner writes the discriminator first. Other field orders still need parsing.
  if (trimmed.startsWith("{") && !trimmed.startsWith('{"$read":"text",')) {
    result.view = parseReadOutput(output)
    result.kind = result.view?.kind
  } else if (trimmed) {
    result.kind = "text"
  }
  readCache.set(tool, result)
  return result
}

export function fileReadKind(tool: ToolCard | undefined) {
  return readResult(tool)?.kind
}

export function fileReadView(tool: ToolCard | undefined): ReadView | undefined {
  const result = readResult(tool)
  if (!result?.kind) return undefined
  return result.view ??= parseReadOutput(result.output)
}

function parseReadOutput(output: string): ReadView | undefined {
  try {
    const parsed: unknown = JSON.parse(output)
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
        return { kind: "image", src: `data:${mime};base64,${record.b64}` }
      }
    }
  } catch {
    // Older sessions stored Read output as plain text.
  }
  return { kind: "text", content: output, startLine: 1 }
}
