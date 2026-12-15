const cuaJsTool = "mcp__cua_repl__js"
const TITLED_JS_TOOLS = new Set([cuaJsTool, "mcp__node_repl__js", "mcp__registered_computers__js"])

function completeArgs(inputText: string | undefined): Record<string, unknown> | undefined {
  if (!inputText) return undefined
  try {
    const input: unknown = JSON.parse(inputText)
    if (typeof input === "object" && input !== null && !Array.isArray(input)) return input as Record<string, unknown>
  } catch {
    // Streaming input can end inside a JSON token.
  }
  return undefined
}

/** The model names each `js` call of the Computer Use plugin; the card shows that name once it is complete. */
export function replToolTitle(name: string, inputText: string | undefined): string | undefined {
  if (!TITLED_JS_TOOLS.has(name)) return undefined
  const title = completeArgs(inputText)?.title
  return typeof title === "string" ? title.trim() || undefined : undefined
}
