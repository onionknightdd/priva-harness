import { createViewerController, DocViewer } from "@p10node/office-engine"
import { useTheme } from "next-themes"
import * as React from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import type { PreviewFile } from "@/features/files/model/file.types"
import { officeEditorZh } from "@/i18n/locales/office-editor"
import { readFileContent, SandboxFilesApiError, saveFileContent } from "@/lib/api/sandbox-files"
import { useDraftStore, useFileScope } from "@/features/drafts/draft-context"
import { OfficeRecovery } from "./office-recovery"
import { PreviewRequestState } from "../preview-request-state"

type OfficeFileEditorProps = {
  file: PreviewFile
  active?: boolean
  onDirtyChange: (dirty: boolean) => void
  onSaved: () => void
}

export function OfficeFileEditor({ file, active = true, onDirtyChange, onSaved }: OfficeFileEditorProps) {
  const { t, i18n } = useTranslation()
  const { resolvedTheme } = useTheme()
  const [controller] = React.useState(createViewerController)
  const store = useDraftStore()
  const scope = useFileScope()
  const [source, setSource] = React.useState<{ blob: Blob; etag: string; recovery: OfficeRecovery }>()
  const [loadError, setLoadError] = React.useState("")
  const [conflict, setConflict] = React.useState(false)

  React.useEffect(() => {
    const request = new AbortController()
    const recovery = new OfficeRecovery(store, { scope, path: file.path, kind: "office" }, controller, onDirtyChange)
    readFileContent(file.path, request.signal).then(async original => {
      const content = await recovery.open(original, file.name)
      if (request.signal.aborted) return
      setConflict(content.etag !== original.etag)
      setSource({ ...content, recovery })
    }).catch((error: Error) => {
      if (!request.signal.aborted) setLoadError(error.message)
    })
    const hide = () => { if (document.hidden) void recovery.capture() }
    document.addEventListener("visibilitychange", hide)
    return () => {
      document.removeEventListener("visibilitychange", hide)
      recovery.dispose()
      request.abort()
    }
  }, [controller, file.name, file.path, onDirtyChange, scope, store])

  React.useEffect(() => {
    if (!active) void source?.recovery.capture()
  }, [active, source])

  if (!source) return <PreviewRequestState loading={!loadError} error={loadError} />

  const save = async (blob: Blob) => {
    try {
      const version = source.recovery.version()
      const etag = await saveFileContent(file.path, source.etag, blob)
      source.recovery.saved(etag, version)
      setSource({ ...source, etag })
      setConflict(false)
      onSaved()
    } catch (error) {
      if (error instanceof SandboxFilesApiError && error.status === 412) {
        setConflict(true)
        throw new Error(t("filePreview.officeEditor.conflict"))
      }
      throw error
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col" onInputCapture={source.recovery.input} onKeyDownCapture={source.recovery.cancelInput}>
      {conflict && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted px-3 py-2 text-sm">
          {t("filePreview.officeEditor.conflict")}
          <Button size="sm" variant="outline" onClick={() => controller.fileAction("original")}>
            {t("filePreview.officeEditor.downloadCopy")}
          </Button>
        </div>
      )}
      <DocViewer
        src={source.blob}
        name={file.name}
        controller={controller}
        editable
        fileMenu={false}
        allowOpen={false}
        allowEdit={false}
        captureSelectAll={false}
        comments={active ? undefined : false}
        locale={i18n.language}
        strings={i18n.language === "zh-CN" ? officeEditorZh : workspaceSaveLabel}
        theme={{ mode: resolvedTheme === "dark" ? "dark" : "light", tokens: editorTokens }}
        style={{ flex: 1, minHeight: 0 }}
        onLoad={source.recovery.attach}
        onDirtyChange={source.recovery.stateChanged}
        onSave={save}
      />
    </div>
  )
}

const workspaceSaveLabel = { bar: { saveTitle: "Save to workspace (Ctrl/⌘+S)" } }
const editorTokens = {
  font: "var(--font-sans)",
  chrome: "var(--card)",
  ebar: "var(--card)",
  border: "var(--border)",
  text: "var(--foreground)",
  muted: "var(--muted-foreground)",
  pop: "var(--popover)",
}
