import { openApplication, type Conversation } from "@/features/desktop-app/api"
import { expected, type Source } from "./api"
import type { ProjectController } from "./use-project"

export function openNative(studio: ProjectController, part: Source, conversation?: Conversation) {
  const project = studio.project!
  return openApplication({ ...expected(project), session: studio.session, conversation,
    app: part.engine, sourceId: part.id, draftId: project.draft?.id })
}
