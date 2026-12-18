import * as React from "react"
import { useDraftSelector, useDraftStore, useFileScope } from "@/features/drafts/draft-context"
import { useOptionalWorkspaceFiles } from "@/features/workspace/workspace-files-context"

// A reading position belongs to an annotated file, not to every file viewed.
// Bind listeners after restoration so initial layout events cannot erase it.
export function useReadingPosition<T>(path: string | undefined, ready: boolean,
  restore: (value: T) => void, listen: (save: (value: T) => void) => () => void) {
  const scope = useFileScope()
  const store = useDraftStore()
  const pending = useOptionalWorkspaceFiles()?.pendingAnnotation
  const count = useDraftSelector(() => path && store?.find({ scope, path, kind: "annotations" })?.count)
  const active = !!path && ready && !!count && !pending
  const bind = React.useEffectEvent(listen)
  const apply = React.useEffectEvent(restore)
  React.useEffect(() => {
    if (!active || !store) return
    let closed = false
    let cleanup: (() => void) | undefined
    const target = { scope, kind: "view" as const, path }
    void store.json<T>(target).then(value => {
      if (closed) return
      if (value !== undefined) apply(value)
      cleanup = bind(position => {
        if (!closed && store.find({ scope, path, kind: "annotations" })) store.save(target, position, {}, 1500)
      })
    }).catch(() => store.report("read"))
    return () => { closed = true; cleanup?.() }
  }, [store, scope, active, path])
}
