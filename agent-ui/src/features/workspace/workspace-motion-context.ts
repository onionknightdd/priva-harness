import { createContext, useContext } from "react"
import type { Reference } from "./motion/api"

export type MotionDraft = string | Reference | { project: Reference; question: string }[]
export type DraftTarget = { sessionId: string | null; append: (draft: MotionDraft) => void }
export type MotionTarget = { projectId: string; sessionId: string }
type MotionNavigation = {
  composer?: DraftTarget
  bindComposer: (composer?: DraftTarget) => void
  target?: MotionTarget
  open: (projectId: string, sessionId: string) => void
  consume: (target: MotionTarget) => void
}

export const MotionContext = createContext<MotionNavigation | null>(null)
export function useWorkspaceMotion() { return useContext(MotionContext) }
