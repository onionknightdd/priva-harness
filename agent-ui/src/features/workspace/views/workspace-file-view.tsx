import * as React from "react"
import { useTranslation } from "react-i18next"
import { Skeleton } from "@/components/ui/skeleton"
import { useSidebar } from "@/components/ui/sidebar"
import { useRecoverableBrowser } from "@/features/file-browser/use-file-recovery"
import { useFileScope } from "@/features/drafts/draft-context"
import { useWorkspaceTab } from "../workspace-files-context"
import { WorkspaceOpeningContext } from "../use-workspace-opening"
import { useActiveSession } from "@/features/chat-session/chat-session-context"

const WorkspaceFileContent = React.lazy(async () => {
  const { FileBrowserContent } = await import("@/features/file-browser")

  function Content(props: React.ComponentProps<typeof FileBrowserContent>) {
    const opening = React.useContext(WorkspaceOpeningContext)
    // Defer only the first mount. Reopening must keep editors and scroll state.
    const [mounted, setMounted] = React.useState(!opening && props.active !== false)
    if (!mounted && (opening || props.active === false)) return <BrowserSkeleton />
    if (!mounted) setMounted(true)
    return <FileBrowserContent {...props} />
  }

  return { default: Content }
})

export function WorkspaceFileView() {
  const scope = useFileScope()
  return <WorkspaceBrowser key={scope} />
}

function BrowserSkeleton() {
  const { t } = useTranslation()
  return (
    <div className="space-y-3 p-2" role="status" aria-label={t("common.loading")}>
      <Skeleton className="h-7 w-full" />
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  )
}

function WorkspaceBrowser() {
  const { activeTabId } = useWorkspaceTab()
  const { runCwd } = useActiveSession()
  const { isMobile, open, openMobile } = useSidebar()
  const active = activeTabId === "files" && (isMobile ? openMobile : open)
  const browser = useRecoverableBrowser(active, true)
  return (
    <React.Suspense fallback={<BrowserSkeleton />}>
      <WorkspaceFileContent
        browser={browser}
        active={active}
        className="h-full p-0"
        compact
        initialDirectory={runCwd || undefined}
      />
    </React.Suspense>
  )
}
