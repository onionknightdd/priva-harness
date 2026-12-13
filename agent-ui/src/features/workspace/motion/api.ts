import { z } from "zod"

export type Session = { provider: string; sessionId: string; cwd: string } | { provider: "standalone"; cwd: string }
const identity = z.string().min(1).max(160)
export const elementSelectionSchema = z.strictObject({
  target: z.strictObject({
    path: z.string().min(1).max(240), id: identity.optional(), hfId: identity.optional(), className: identity.optional(),
  }).refine(target => !!(target.id || target.hfId || target.className)),
  seconds: z.number().nonnegative(), label: z.string().min(1).max(100),
})
const projectReference = z.strictObject({
  projectId: z.uuid(), title: z.string().min(1).max(100), directory: z.string().min(1).max(8192),
})
export const motionReferenceSchema = projectReference.partial({ directory: true }).extend({
  element: elementSelectionSchema.extend({ revision: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
}).refine(ref => !!(ref.directory || ref.element))
export type Reference = z.infer<typeof motionReferenceSchema>
export type StandaloneReference = z.infer<typeof projectReference>

export function elementTime(seconds: number) {
  const tenths = Math.round(seconds * 10)
  return String(Math.floor(tenths / 600)).padStart(2, "0") + ":" + String(Math.floor(tenths / 10) % 60).padStart(2, "0") + "." + tenths % 10
}
export type Project = { id: string; title: string }
export type ProjectList = { projects: Project[]; selectedProjectId?: string; nextCursor?: string }
export type Template = { id: string; title: string; duration: number }
export type Version = { versionId: string; versionNumber: number; createdAt: number; summary?: string; isCurrent: boolean; restorable: boolean }
export type Job = {
  id: string
  state: "pending" | "running" | "cancelling" | "completed" | "failed" | "cancelled"
  createdAt: number
  versionId?: string
  stage?: string
  outputName: string
  error?: string
}
export type Detail = {
  projectId: string
  revision: string
  currentVersionId: string
  currentVersionNumber: number
  exports: Job[]
}
export type Seat = { key: string; url: string; project: Detail }

export function exportActive(job?: Job) {
  return !!job && ["pending", "running", "cancelling"].includes(job.state)
}

export async function post<T>(route: string, session: Session, data: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/sandbox/motion/" + route, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session, ...data }), signal, keepalive: route === "seat",
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body.detail ?? response.statusText)
  return body
}

export async function installedTemplates() {
  const response = await fetch("/api/sandbox/motion/templates")
  if (!response.ok) throw new Error(response.statusText)
  return response.json() as Promise<{ templates: Template[] }>
}

export function call<T>(session: Session, name: string, args: object, signal?: AbortSignal) {
  return post<T>("call", session, { name, args }, signal)
}

export function outputURL(session: Session, projectId: string, jobId: string) {
  return "/api/sandbox/motion/output?" + new URLSearchParams({ ...session, projectId, jobId })
}

// A disk-backed File can fail to upload across the Studio origin. Keep the
// Blob disk-backed while making the File transferable without reading bytes.
export function localFiles(files: FileList | null) {
  return Array.from(files ?? [], file =>
    new File([file.slice()], file.name, { type: file.type, lastModified: file.lastModified }))
}
