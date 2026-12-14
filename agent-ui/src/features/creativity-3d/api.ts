import { z } from "zod"
import type { ModelAnchor } from "@/features/agent-message/file-annotation"

export type Workspace = { provider: string; sessionId: string; cwd: string } | { provider: "standalone"; cwd: string }
export const spaceName = { viewer: "Viewer", studio: "Studio", cad: "CAD" }
export type Space = keyof typeof spaceName
export type Triple = [number, number, number]
export type Tool = "select" | "pan" | "measure" | "section" | "screenshot" | "reference" | "focus" | "move" | "rotate" | "scale" | "material" | "dimensions" | "hole"
export type Engine = "blender" | "freecad" | "viewer"
export type Finish = { color?: string; roughness?: number; metallic?: number }
export type SceneObject = {
  id: string; name: string; position: Triple; rotation: Triple; scale: Triple; dimensions: Triple; bevel: number; material: Finish
}
export type Hole = { id: string; name: string; x: number; y: number; diameter: number; group: string }
export type Plate = { length: number; width: number; height: number; holes: Hole[] }
export type Asset = { id: string; digest: string; name: string; bytes: number }
export type Geometry = { volume: number; solids: number; faces: number; bounds: [Triple, Triple] }
export type Source = {
  id: string; title: string; engine: Engine; engineVersion?: string; preview: Asset; source: Asset
  objects?: SceneObject[]; design?: Plate | null; geometry?: Geometry; unit: "m" | "mm" | "cm" | "in" | "file" | "unknown"; offset: Triple
}
export type Summary = { id: string; summary: string; revision: number; createdAt: string; restoredFrom?: string; actor: "user" | "agent" }
export type Version = Summary & { sources: Source[] }
export type Draft = {
  id: string; baseVersionId: string; sourceId: string; summary: string; impactHash: string; sources: Source[]
  mode: "headless" | "live" | "desktop" | "import"; changes: string[]; sequence: number
}
export type Native = { id: string; owner: "agent" | "human"; leaseUntil: number; epoch: number; app: "blender" | "freecad"; error?: string
  versionId: string; sourceId: string; projectId: string; draftId?: string; dirty: boolean }
export type Output = { id: string; asset: Asset; sourceId: string; versionId: string; createdAt: string
  checks?: { triangles: number; openEdges: number; windingErrors: number; degenerate: number } }
export type Project = { projectId: string; title: string; head: Version; draft?: Draft; outputs: Output[]; history: Summary[]; native?: Native }
export type Catalog = { projects: { id: string; title: string; revision: number; draftId?: string }[]; engines: Engine[] }
export type Job = { jobId: string; projectId: string; phase: string; error?: string; result?: { projectId: string; output?: Output; draft?: Pick<Draft, "id" | "sourceId" | "mode" | "summary" | "changes" | "impactHash"> } }
export type Selection = { sourceId: string; objectId?: string; featureId?: string; anchor?: ModelAnchor }
export type ImportFile = { file?: File; path?: string; name: string }
export type Target = { mode?: "desktop"; projectId?: string; sessionId?: string | null; file?: ImportFile; space?: Space; selection?: Selection; directory?: string }
const name = z.string().trim().min(1).max(100)
export const referenceSchema = z.strictObject({
  projectId: z.uuid(), versionId: z.uuid(), revision: z.int().positive(), title: name, label: name,
  directory: z.string().min(1).max(8192).optional(), sourceId: z.uuid(), objectId: z.uuid().optional(), featureId: z.uuid().optional(),
  previewDigest: z.string().regex(/^[0-9a-f]{64}$/), sourceNodePath: z.array(z.int().nonnegative()).max(128).optional(),
  faceIndex: z.int().nonnegative().optional(), instanceIndex: z.int().nonnegative().optional(),
  hit: z.tuple([z.number(), z.number(), z.number()]).optional(),
})
export type Reference = z.infer<typeof referenceSchema>

export const base = "/api/sandbox/creativity-3d"
export const nativeBase = "/api/sandbox/native-applications"
export const requestId = () => crypto.randomUUID()
export function expected(project: Project) {
  return { projectId: project.projectId, expectedVersionId: project.head.id, expectedRevision: project.head.revision }
}

export async function send<T>(path: string, data: object, signal?: AbortSignal, method = "POST", headers?: Record<string, string>): Promise<T> {
  const form = data instanceof FormData
  const response = await fetch(path, { method, signal, headers: { ...(!form && { "Content-Type": "application/json" }), ...headers },
    body: method === "GET" ? undefined : form ? data : JSON.stringify(data) })
  if (!response.headers.get("content-type")?.includes("json")) throw new Error(response.statusText || "Runner unavailable")
  const body = await response.json()
  if (!response.ok) throw new Error(body.detail || response.statusText)
  return body
}
export function call<T>(session: Workspace, name: string, args: object = {}, signal?: AbortSignal) {
  return send<T>(base + "/call", { session, name, args }, signal)
}
export function enqueue(session: Workspace, name: string, args: object, file?: File) {
  const request = { ...args, requestId: requestId() }
  if (file) {
    const form = new FormData()
    form.append("metadata", JSON.stringify({ session, args: request }))
    form.append("file", file)
    return send<Job>(base + "/import", form)
  }
  return send<Job>(base + "/call", { session, name, args: request, background: true })
}
export function assetUrl(session: Workspace, projectId: string, versionId: string, id: string, kind: "preview" | "output" | "source", draftId?: string, download = false) {
  const params = new URLSearchParams({ ...session, projectId, versionId, kind })
  if (draftId) params.set("draftId", draftId)
  if (download) params.set("download", "1")
  return base + "/assets/" + id + "?" + params.toString()
}
export function socketUrl(path: string) {
  const url = new URL(path, window.location.href)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  return url.href
}
export function engineName(engine: Engine) {
  return engine === "blender" ? "Blender" : engine === "freecad" ? "FreeCAD" : "Viewer"
}
export function shortNumber(n: number) {
  return String(Number(n.toFixed(3)))
}
// Two imports of one .blend keep the same object IDs. Scope browser nodes
// to their source just as the engine and the selection reference do.
export function nodeKey(sourceId: string, objectId?: string) {
  return objectId ? sourceId + "/" + objectId : sourceId
}

export function sameSelection(a: Selection, b: Selection) {
  return a.sourceId === b.sourceId && a.objectId === b.objectId && a.featureId === b.featureId
}
export function firstSelection(sources: Source[], space: Space): Selection | undefined {
  const source = (space === "studio" ? sources.find(s => s.engine === "blender") : space === "cad" ? sources.find(s => s.engine === "freecad") : undefined) ?? sources[0]
  if (!source) return
  const first = source.objects?.find(o => o.name === "Lens ring") ?? source.objects?.[0]
  return { sourceId: source.id, objectId: first?.id, featureId: source.design?.holes[0]?.id }
}
export function activeSource(sources: Source[], pick?: Selection) {
  return sources.find(s => s.id === pick?.sourceId)
}
export function referenceFor(session: Workspace, project: Project, pick: Selection, label: string): Reference {
  const item = activeSource(project.head.sources, pick)
  const locator = pick.anchor?.locator
  return referenceSchema.parse({
    projectId: project.projectId, versionId: project.head.id, revision: project.head.revision, title: project.title, label: label.slice(0, 100),
    ...(session.provider === "standalone" && { directory: session.cwd }), sourceId: pick.sourceId, previewDigest: item?.preview.digest,
    objectId: pick.objectId, featureId: pick.featureId, hit: pick.anchor?.position, sourceNodePath: locator?.sourceNodePath,
    faceIndex: locator?.faceIndex, instanceIndex: locator?.instanceIndex,
  })
}

const preview = z.object({
  mode: z.literal("desktop").optional(),
  projectId: z.uuid(), space: z.enum(["viewer", "studio", "cad"]).optional(), sourceId: z.uuid().optional(),
  objectId: z.uuid().optional(), featureId: z.uuid().optional(),
})
export function designTarget(value: unknown): Target | undefined {
  if (typeof value === "string") {
    try { return designTarget(JSON.parse(value)) } catch { return undefined }
  }
  const result = preview.safeParse(value)
  if (!result.success) return
  const { projectId, space, sourceId, objectId, featureId, mode } = result.data
  if ((objectId || featureId) && !sourceId) return
  if (mode && !(sourceId && (space === "studio" || space === "cad"))) return
  return { projectId, space, ...(mode && { mode }), selection: sourceId ? { sourceId, objectId, featureId } : undefined }
}
