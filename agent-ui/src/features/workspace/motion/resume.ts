import { z } from "zod"
import { RUN_HARNESS_IDS } from "@/features/sidebar/header/harness-options"
import type { Session } from "./api"

const path = z.string().min(1).max(8192)
const conversation = z.object({
  provider: z.enum(RUN_HARNESS_IDS), sessionId: z.string().min(1).max(256), cwd: path,
})
const bookmark = z.object({
  cwd: path, directory: path.optional(), projectId: z.uuid(), seconds: z.number().nonnegative(),
})
export type MotionReload = z.infer<typeof conversation>
const reloadKey = "priva.motion.reload"
const key = (provider: string, id: string) => `priva.motion.position.${provider}.${id}`

// One tab owns its playback positions. Never persist a Studio URL or seat key.
function read<T>(name: string, schema: z.ZodType<T>): T | undefined {
  if (typeof window === "undefined") return
  try {
    const value = window.sessionStorage.getItem(name)
    if (value) return schema.safeParse(JSON.parse(value)).data
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof DOMException)) throw error
  }
}

function write(name: string, value?: object) {
  if (typeof window === "undefined") return
  try {
    if (value) window.sessionStorage.setItem(name, JSON.stringify(value))
    else window.sessionStorage.removeItem(name)
  } catch (error) {
    // Browsers can disable storage or reject writes when the quota is reached.
    if (!(error instanceof DOMException)) throw error
  }
}

export function motionBookmark(home: Session) {
  if (!("sessionId" in home)) return
  const saved = read(key(home.provider, home.sessionId), bookmark)
  return saved?.cwd === home.cwd ? saved : undefined
}

export function rememberMotion(home: Session, workspace: Session, projectId: string, seconds: number) {
  if (!("sessionId" in home) || !Number.isFinite(seconds) || seconds < 0) return
  if ("sessionId" in workspace && (workspace.provider !== home.provider ||
    workspace.sessionId !== home.sessionId || workspace.cwd !== home.cwd)) return
  write(key(home.provider, home.sessionId), {
    cwd: home.cwd, projectId, seconds, directory: workspace.provider === "standalone" ? workspace.cwd : undefined,
  })
}

export function forgetMotion(provider: string, sessionId: string) {
  write(key(provider, sessionId))
}

export function markMotionReload(home?: Session) {
  write(reloadKey, home && "sessionId" in home ? home : undefined)
}

export function readMotionReload() {
  if (typeof window === "undefined") return
  const navigation = window.performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined
  if (navigation?.type !== "reload") return
  const home = read(reloadKey, conversation)
  return home && motionBookmark(home) ? home : undefined
}
