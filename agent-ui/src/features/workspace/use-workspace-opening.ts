import * as React from "react"
import { useSidebar } from "@/components/ui/sidebar"

export const WorkspaceOpeningContext = React.createContext(false)

export function useWorkspaceOpening(contentRef: React.RefObject<HTMLElement | null>) {
  const { open, isMobile } = useSidebar()
  const [entered, setEntered] = React.useState(open)

  React.useLayoutEffect(() => {
    const panel = contentRef.current?.closest('[data-slot="sidebar-container"]')
    const slide = open && !isMobile && panel?.getAnimations().find(animation =>
      "transitionProperty" in animation && animation.transitionProperty === "translate"
    )
    if (!slide) {
      setEntered(open)
      return
    }

    // A reversed slide cancels the previous transition. Only the latest open
    // may release the preview, including when motion is disabled mid-slide.
    let current = true
    const finish = () => { if (current) setEntered(true) }
    void slide.finished.then(finish, finish)
    return () => { current = false }
  }, [contentRef, open, isMobile])

  return {
    opening: !isMobile && open && !entered,
    entered: !isMobile && open && entered,
  }
}
