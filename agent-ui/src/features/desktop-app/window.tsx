import { useTranslation } from "react-i18next"
import { useDesktopApp } from "./context"
import { StreamingAppsIcon } from "./streaming-apps-icon"

export function DesktopAppWindow() {
  const { app, workspace } = useDesktopApp()
  const { t } = useTranslation()
  return <div ref={workspace} className="relative min-h-0 flex-1 overflow-hidden" data-slot="desktop-app-window" aria-label={t("streamingApps.title")}>
    {!app && <div className="flex size-full flex-col items-center justify-center gap-2 px-6 text-center">
      <StreamingAppsIcon className="mb-1 size-7" strokeWidth={1.75} />
      <p className="text-sm font-medium">{t("streamingApps.empty")}</p>
      <p className="text-xs text-muted-foreground">{t("streamingApps.hint")}</p>
    </div>}
  </div>
}
