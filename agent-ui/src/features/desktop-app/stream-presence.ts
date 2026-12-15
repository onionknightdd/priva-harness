import { useSyncExternalStore } from "react"

export type StreamSessions = { application?: string; computer?: string }
let current: { provider: string; streams: StreamSessions } | undefined
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

// One lifecycle socket serves the whole sidebar. A row re-renders only
// when its own boolean changes, including while another chat is selected.
export function setStreamSessions(provider: string, streams: StreamSessions) {
  if (current?.provider === provider && current.streams.application === streams.application &&
    current.streams.computer === streams.computer) return
  current = { provider, streams }
  for (const listener of listeners) listener()
}

export function useSessionStream(provider: string | null, sessionId: string) {
  return useSyncExternalStore(subscribe, () => current?.provider === provider &&
    (current.streams.application === sessionId || current.streams.computer === sessionId), () => false)
}
