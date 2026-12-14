import { createContext, useContext } from "react"
import type { Reference, Target } from "./api"

export type Composer = { sessionId: string | null; append: (value: string | Reference) => void }
export const CreativityContext = createContext<{
  target?: Target
  consume: (target: Target) => void
  open: (target: Target) => void
  composer?: Composer
  bindComposer: (composer?: Composer) => void
  expand: () => () => void
  revealChat: () => void
} | null>(null)
export const useCreativity = () => useContext(CreativityContext)
