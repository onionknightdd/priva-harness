import * as React from "react"
import { createRoot } from "react-dom/client"
import i18n from "../../../../src/i18n"
import "../../../../src/index.css"
import { SidebarProvider } from "../../../../src/components/ui/sidebar"
import { FileBrowserPage } from "../../../../src/features/file-browser/file-browser-page"
import { UploadQueueContext } from "../../../../src/features/uploads/upload-queue-context"
import { WorkspaceFilesProvider, useOptionalWorkspaceFiles } from "../../../../src/features/workspace/workspace-files-context"

const query = new URLSearchParams(location.search)
await i18n.changeLanguage(query.has("zh") ? "zh-CN" : "en")
document.documentElement.classList.toggle("dark", query.has("dark"))

export function Preview() {
  const { openFileInWorkspace, registerFileAnnotationComposer } = useOptionalWorkspaceFiles()!
  React.useEffect(() => registerFileAnnotationComposer(() => true), [registerFileAnnotationComposer])
  React.useEffect(() => {
    openFileInWorkspace(query.get("file")!, { previewMode: query.has("annotate") ? "edit" : "render" })
  }, [openFileInWorkspace])
  return <FileBrowserPage compact />
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <SidebarProvider className="h-screen min-h-0" stateCookieName={false} widthCookieName={false}>
      <WorkspaceFilesProvider>
        <UploadQueueContext value={{ enqueueFiles: () => { throw new Error("Unexpected upload") } }}>
          <Preview />
        </UploadQueueContext>
      </WorkspaceFilesProvider>
    </SidebarProvider>
  </React.StrictMode>,
)
