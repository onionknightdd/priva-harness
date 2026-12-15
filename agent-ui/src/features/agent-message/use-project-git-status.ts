import { useEffect, useRef, useState } from "react"

import { dispatchGitUpdated, GIT_UPDATED_EVENT, readGitSummary, type GitSummary, type GitUpdatedDetail } from "@/lib/api/git-repository"
import { readGitStatus, type GitStatus } from "@/lib/api/git-status"

export type ProjectGitStatusOptions = {
  cwd: string
  conversationKey: number
  isStreaming: boolean
  enabled?: boolean
  summary?: boolean
}

type State = {
  cwd: string
  conversationKey: number
  status: GitStatus | null
  summary: GitSummary | null
  error: string | null
}

export function useProjectGitStatus({ cwd, conversationKey, isStreaming, enabled = true, summary = false }: ProjectGitStatusOptions) {
  const [state, setState] = useState<State | null>(null)
  const [revision, setRevision] = useState(0)
  const rootRef = useRef<{ cwd: string; root: string | null } | null>(null)
  const notifyingRef = useRef(false)
  const previousScopeRef = useRef<ProjectGitStatusOptions | null>(null)

  useEffect(() => {
    if (!enabled || !cwd) return
    let controller: AbortController | undefined
    const refresh = () => {
      controller?.abort()
      if (document.visibilityState === "hidden") return
      const request = new AbortController()
      controller = request
      const read = summary ? readGitSummary : readGitStatus
      void read(cwd, request.signal).then(
        (status: GitStatus | GitSummary) => {
          if (!request.signal.aborted) {
            rootRef.current = { cwd, root: status.root }
            setState((previous) => {
              // Keep the current numbers through an overlay's exit and re-open.
              // The next full read refreshes them in place, without a loading flash.
              const last = previous?.cwd === cwd && previous.conversationKey === conversationKey ? previous.summary : null
              const sameHead = last && last.root === status.root && last.branch === status.branch && last.commit === status.commit
              return {
                cwd, conversationKey, status, error: null,
                summary: "files" in status ? status : sameHead ? last : null,
              }
            })
          }
        },
        (error: unknown) => {
          if (!request.signal.aborted) setState({ cwd, conversationKey, status: null, summary: null, error: error instanceof Error ? error.message : String(error) })
        }
      )
    }
    const gitUpdated = (event: Event) => {
      if (notifyingRef.current) return
      const detail = (event as CustomEvent<GitUpdatedDetail>).detail
      if (!detail || detail.cwd === cwd || (detail.root && (cwd === detail.root || cwd.startsWith(`${detail.root.replace(/\/$/, "")}/`)))) refresh()
    }
    refresh()
    window.addEventListener("focus", refresh)
    window.addEventListener(GIT_UPDATED_EVENT, gitUpdated)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      controller?.abort()
      window.removeEventListener("focus", refresh)
      window.removeEventListener(GIT_UPDATED_EVENT, gitUpdated)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [cwd, conversationKey, isStreaming, enabled, revision, summary])

  useEffect(() => {
    const previous = previousScopeRef.current
    previousScopeRef.current = { cwd, conversationKey, isStreaming, enabled }
    if (!enabled || !cwd || !previous) return
    if (previous.cwd === cwd && previous.conversationKey === conversationKey && previous.isStreaming === isStreaming && previous.enabled === enabled) return
    // Agent runs can change files or branches outside the Git panel. Notify the
    // other views only on lifecycle transitions, never in response to a read.
    notifyingRef.current = true
    try {
      dispatchGitUpdated({ cwd, root: rootRef.current?.cwd === cwd ? rootRef.current.root : null })
    } finally {
      notifyingRef.current = false
    }
  }, [cwd, conversationKey, isStreaming, enabled])

  // Do not show the previous project's branch while the next request loads.
  const current = enabled && state?.cwd === cwd && state.conversationKey === conversationKey ? state : null
  return {
    status: current?.status ?? null,
    summary: current?.summary ?? null,
    error: current?.error ?? null,
    retry: () => setRevision((value) => value + 1),
  }
}
