import type { StreamFrame } from "./run-stream-reducer"

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export function isMotionPreview(name: string) {
  return /^(?:mcp__openmotion__)?openmotion_open_preview$/i.test(name)
}

export function motionProjectId(value: unknown): string | undefined {
  if (typeof value === "string") {
    try { return motionProjectId(JSON.parse(value)) } catch { return undefined }
  }
  if (!value || typeof value !== "object" || !("projectId" in value)) return
  return typeof value.projectId === "string" && uuid.test(value.projectId) ? value.projectId : undefined
}

export function isDesignPreview(name: string) {
  return /^(?:mcp__creativity_3d__)?creativity_3d_open_preview$/i.test(name)
}

export function createMotionNavigation() {
  return createPreviewNavigation(isMotionPreview, motionProjectId)
}

export function createPreviewNavigation<T>(matches: (name: string) => boolean, parse: (value: unknown) => T | undefined) {
  const calls = new Map<string, { input?: unknown; raw: string }>()
  let session: string | null | undefined
  return (frame: StreamFrame, id?: string | null) => {
    if ((session && id && session !== id) || frame.type === "session.snapshot" || frame.type === "session.rebound") calls.clear()
    if (id) session = id
    if (!frame.id || !frame.type?.startsWith("tool.")) return
    if (frame.replay || frame.ok === false) {
      calls.delete(frame.id)
      return
    }
    if (frame.type === "tool.started" && matches(frame.name ?? "")) {
      calls.set(frame.id, { input: frame.input, raw: "" })
    }
    const call = calls.get(frame.id)
    if (!call) return
    if (frame.input) call.input = frame.input
    if (frame.type === "tool.input_delta") call.raw += frame.chunk ?? ""
    if (frame.type !== "tool.completed") return
    calls.delete(frame.id)
    if (id) return parse(call.input) ?? parse(call.raw) ?? parse(frame.output)
  }
}
