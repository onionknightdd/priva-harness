import { useEffect, useRef, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"

/** Minimal accessible dialog for inspecting a Diagram or Svg at full viewport width. */
export function VisualLightbox({ open, title, onClose, originRef, children }: {
  open: boolean
  title: string
  onClose: () => void
  originRef?: React.RefObject<HTMLElement | null>
  children: ReactNode
}) {
  const { t } = useTranslation()
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const origin = originRef?.current ?? null
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    closeRef.current?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      document.body.style.overflow = previousOverflow
      const target = origin ?? previous
      if (target?.isConnected) target.focus({ preventScroll: true })
    }
  }, [open, onClose, originRef])

  if (!open || typeof document === "undefined") return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-slot="a2ui-visual-lightbox"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 sm:p-8"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="a2ui-answer a2ui-lightbox-panel">
        <div className="a2ui-lightbox-header">
          <p className="a2ui-lightbox-title">{title}</p>
          <Button
            ref={closeRef}
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <XIcon className="size-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="a2ui-lightbox-body">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
