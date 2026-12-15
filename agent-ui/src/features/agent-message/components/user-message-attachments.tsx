import { useTranslation } from "react-i18next"

import { FilePathLink } from "@/features/files/file-path-link"
import { cn } from "@/lib/utils"
import { ImageToolPreview } from "./image-tool-preview"

import type { MessageAttachment } from "../message-attachment"

export function UserMessageAttachments({ attachments, compact = false }: { attachments: MessageAttachment[]; compact?: boolean }) {
  const { t } = useTranslation()
  return (
    <div role="list" aria-label={t("agentMessage.messageAttachments")}
      className={compact ? "inline" : "flex min-w-0 flex-wrap gap-2 whitespace-normal"}>
      {attachments.map((attachment) => (
        <span role="listitem" key={attachment.path} className={cn("min-w-0 max-w-full", compact && "mr-2")}>
          {!compact && attachment.mimeType.startsWith("image/") ? (
            <ImageToolPreview path={attachment.path} alt={attachment.name} variant="message"
              className="max-h-24 [&_img]:max-h-24" />
          ) : (
            <FilePathLink path={attachment.path} label={attachment.name} tooltip={attachment.name} wrap showIcon variant="code" />
          )}
        </span>
      ))}
    </div>
  )
}
