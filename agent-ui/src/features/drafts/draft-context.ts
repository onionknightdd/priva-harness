import * as React from "react"
import { UNSCOPED, type DraftStore, type DraftEntry } from "./draft-store"

export const DraftContext = React.createContext<DraftStore | null>(null)
export const FileScope = React.createContext(UNSCOPED)
export const Route = React.createContext({ session: UNSCOPED, chat: false })
export const useDraftStore = () => React.useContext(DraftContext)
export const useDraftRoute = () => React.useContext(Route)
export const useFileScope = () => React.useContext(FileScope)
const idle = () => () => {}
export function useDraftSelector<T>(select: (items: DraftEntry[], ready: boolean) => T) {
  const store = useDraftStore()
  const snapshot = () => {
    const state = store?.getSnapshot()
    return select(state?.entries ?? [], state?.ready ?? !store)
  }
  return React.useSyncExternalStore(store?.subscribe ?? idle, snapshot, snapshot)
}

export function useDraftCounts(scope: string, path?: string, dirty = false) {
  const store = useDraftStore()
  const notes = useDraftSelector(() => store?.counts(scope, path).notes ?? 0)
  const edits = useDraftSelector(() => store?.counts(scope, path).edits ?? 0)
  // An editor can become dirty before its first snapshot is available.
  return { notes, edits: edits || Number(dirty) }
}

export function useDraftTotal(scope: string) {
  const store = useDraftStore()
  return useDraftSelector(() => store?.total(scope) ?? 0)
}
