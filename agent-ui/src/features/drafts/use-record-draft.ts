import * as React from "react"
import type { DraftKind } from "./draft-store"
import { useDraftStore, useFileScope } from "@/features/drafts/draft-context"

// Only user changes call save. Loading a form, hydrating it or navigating
// away must not turn the initial/empty form into a write.
export function useRecordDraft<T>(kind: DraftKind, path: string | undefined, restore: (value: T, changed: boolean, original?: string) => void,
  options: { scope?: string; base?: string; count?: number } = {}) {
  const store = useDraftStore()
  const fallback = useFileScope()
  const { scope = fallback, base, count = 0 } = options
  const target = React.useMemo(() => path ? { kind, scope, path } : null, [kind, scope, path])
  const receive = React.useEffectEvent(restore)
  const edits = React.useRef(0)
  React.useEffect(() => {
    if (!store || !target) return
    let live = true
    const start = edits.current
    void store.json<T>(target).then(value => {
      if (live && start === edits.current && value !== undefined) {
        const original = store.find(target)?.base
        receive(value, base !== undefined && original !== base, original)
      }
    }).catch(() => store.report("read"))
    return () => { live = false }
  }, [store, target, base])
  return React.useMemo(() => ({
    save(value: T) {
      edits.current++
      if (target) store?.save(target, value, { base, count })
    },
    clear() {
      edits.current++
      if (target) store?.remove(target)
    },
  }), [store, target, base, count])
}

export function safeEndpoint(input: string) {
  if (!input) return ""
  try {
    const url = new URL(input)
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash ? input : undefined
  } catch { return undefined }
}
