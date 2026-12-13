import { MotionConfigContext } from "motion/react"
import { useContext, useSyncExternalStore } from "react"

let query: MediaQueryList | undefined

function motionQuery() {
  return query ??= window.matchMedia("(prefers-reduced-motion)")
}

function subscribe(notify: () => void) {
  const media = motionQuery()
  media.addEventListener("change", notify)
  return () => media.removeEventListener("change", notify)
}

// Long-running indicators must also react to preference changes after mounting.
export function useMotionPreference() {
  const { reducedMotion } = useContext(MotionConfigContext)
  const reduce = useSyncExternalStore(subscribe, () => motionQuery().matches, () => false)
  return reduce || reducedMotion === "always"
}
