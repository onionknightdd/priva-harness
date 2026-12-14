import { expected, nativeBase, requestId, send, type Native, type Source } from "./api"
import type { ProjectController } from "./use-project"

export const nativeSessions = nativeBase + "/sessions"
const tab = requestId()
const headers = { "x-priva-tab": tab }
export type ActionName = "take" | "release" | "save" | "close" | "discard"

export async function openNative(studio: ProjectController, part: Source) {
  const project = studio.project!
  await send(nativeBase + "/browser", {})
  return await send<Native>(nativeSessions, { ...expected(project), requestId: requestId(), session: studio.session,
    app: part.engine, sourceId: part.id, draftId: project.draft?.id }, undefined, "POST", headers)
}

export function nativeCall<T>(app: Native, path: string, data: object = {}, method = "POST", signal?: AbortSignal) {
  return send<T>(nativeSessions + "/" + app.id + path, { ...data, expectedEpoch: app.epoch }, signal, method, headers)
}
