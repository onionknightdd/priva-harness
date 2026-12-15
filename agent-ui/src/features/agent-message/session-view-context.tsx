import * as React from "react"

import { getStrictContext } from "@/lib/get-strict-context"
import { useSessionDetails } from "./use-session-details"
import {
  initialSessionViewState,
  selectSessionView,
  shouldResetSessionView,
  type SessionView,
  type SessionViewIdentity,
  type SessionViewState,
} from "./session-view"

type SessionViewContextValue = SessionViewState & {
  details: ReturnType<typeof useSessionDetails>
  canOpenTerminal: boolean
  setView: (view: SessionView) => void
  preserveViewForSession: (id: string) => void
}

const [SessionViewContextProvider, useSessionViewContext] =
  getStrictContext<SessionViewContextValue>("SessionView")

export function SessionViewProvider({
  chatKey,
  sessionId,
  children,
}: SessionViewIdentity & { children: React.ReactNode }) {
  const [state, setState] = React.useState<SessionViewState>(initialSessionViewState)
  const details = useSessionDetails(sessionId, state.view)
  const reboundSession = React.useRef<string | null>(null)
  // Derived-from-props reset during render (React's "information from previous
  // renders" pattern) so the view never flashes the stale state for a frame.
  const [identity, setIdentity] = React.useState<SessionViewIdentity>({ chatKey, sessionId })
  if (identity.chatKey !== chatKey || identity.sessionId !== sessionId) {
    const preservingRebind = identity.chatKey === chatKey && reboundSession.current !== null && reboundSession.current === sessionId
    if (!preservingRebind && shouldResetSessionView(identity, { chatKey, sessionId })) setState(initialSessionViewState)
    reboundSession.current = null
    setIdentity({ chatKey, sessionId })
  }
  const canOpenTerminal = sessionId !== null
  const setView = React.useCallback((view: SessionView) => {
    if (view === "terminal" && !canOpenTerminal) return
    setState((previous) => selectSessionView(previous, view))
  }, [canOpenTerminal])
  const preserveViewForSession = React.useCallback((id: string) => { reboundSession.current = id }, [])
  const value = React.useMemo<SessionViewContextValue>(
    () => ({ details, view: state.view, terminalOpened: state.terminalOpened, canOpenTerminal, setView, preserveViewForSession }),
    [details, state.view, state.terminalOpened, canOpenTerminal, setView, preserveViewForSession]
  )
  return <SessionViewContextProvider value={value}>{children}</SessionViewContextProvider>
}

export function useSessionView(): SessionViewContextValue {
  return useSessionViewContext()
}
