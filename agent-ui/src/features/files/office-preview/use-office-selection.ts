import * as React from "react"
import { usePreviewSelectionReporter, type PreviewSelectionPayload } from "../selection"

// A viewer being prepared must not publish its initial A1 selection, clear the
// live selection, or detach its callbacks when it becomes the visible viewer.
export function useOfficeSelection(fileId: string, staging = false) {
  const reporter = usePreviewSelectionReporter(fileId)
  const hidden = React.useRef(staging)
  const pending = React.useRef<PreviewSelectionPayload | null>(null)
  React.useEffect(() => {
    if (hidden.current && !staging && pending.current) reporter.reportSelection(pending.current)
    hidden.current = staging
  }, [staging, reporter])
  return React.useMemo(() => ({
    clearSelection() {
      pending.current = null
      if (!hidden.current) reporter.clearSelection()
    },
    reportSelection(payload: PreviewSelectionPayload) {
      pending.current = payload
      if (!hidden.current) reporter.reportSelection(payload)
    },
  }), [reporter])
}
