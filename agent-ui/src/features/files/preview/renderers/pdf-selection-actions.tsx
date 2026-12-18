import * as React from "react"
import { BotMessageSquareIcon, CopyIcon } from "lucide-react"
import { useReducedMotionConfig } from "motion/react"
import { useTranslation } from "react-i18next"

import { SelectionActionsPopover } from "@/components/primitives/selection-actions-popover"
import type { PdfFileAnnotation } from "@/features/agent-message/file-annotation"
import { AnnotationPin } from "@/features/annotations/annotation-bar"
import { createPinLayout } from "@/features/annotations/use-annotation-view"
import { useFileAssist } from "@/features/files/element-assist/file-assist-provider"
import { usePreviewSelection, type PreviewSelectionBox } from "@/features/files/selection"
import { useOptionalWorkspaceFiles } from "@/features/workspace/workspace-files-context"
import { writeClipboardText } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

import type { PdfReader } from "./pdf-reader"

function useTouchSelection(reader: PdfReader, host: React.RefObject<HTMLDivElement | null>) {
  React.useEffect(() => {
    const surface = host.current?.parentElement
    if (!surface || !navigator.maxTouchPoints) return
    // EmbedPDF defaults to panMode on touch devices. Only claim a one-finger
    // drag that starts horizontally on text. Leave scrolling and pinch zoom native.
    reader.enablePanSelection()
    let start: Touch | undefined
    let selecting = false
    const begin = (event: TouchEvent) => {
      start = event.touches.length === 1 ? event.touches[0] : undefined
      selecting = false
    }
    const move = (event: TouchEvent) => {
      if (!start || !event.cancelable || !reader.selection.getState().selecting) return
      const touch = event.touches[0]
      if (Math.abs(touch.clientX - start.clientX) > Math.abs(touch.clientY - start.clientY)) selecting = true
      if (selecting) event.preventDefault()
    }
    const cancel = () => {
      if (reader.selection.getState().selecting) reader.selection.clear()
    }
    surface.addEventListener("touchstart", begin, { passive: true })
    surface.addEventListener("touchmove", move, { passive: false })
    surface.addEventListener("pointercancel", cancel)
    return () => {
      surface.removeEventListener("touchstart", begin)
      surface.removeEventListener("touchmove", move)
      surface.removeEventListener("pointercancel", cancel)
    }
  }, [reader, host])
}

function locate(reader: PdfReader, box: PreviewSelectionBox) {
  reader.scroll.scrollToPage({
    pageNumber: box.surfaceIndex + 1, pageCoordinates: { x: box.x, y: box.y },
    alignX: 35, alignY: 35, behavior: "instant",
  })
}

// EmbedPDF maps page points through rotation, zoom and spreads. Its scroller
// is horizontally centered inside the viewport, to the right of the outline.
function projection(reader: PdfReader, host: DOMRect) {
  const viewport = reader.viewport.getMetrics()
  const width = reader.scroll.getLayout().totalContentSize.width * reader.zoom.getState().currentZoomLevel
  const inset = host.width - viewport.width
  const x = inset + Math.max(reader.gap, (viewport.clientWidth - width) / 2) - viewport.scrollLeft
  const y = reader.gap - viewport.scrollTop
  const visible = new Set(reader.scroll.getMetrics().visiblePages)
  return (boxes: PreviewSelectionBox[]) => boxes.flatMap(box => {
    if (!visible.has(box.surfaceIndex + 1)) return []
    const rect = reader.scroll.getRectPositionForPage(box.surfaceIndex, {
      origin: { x: box.x, y: box.y }, size: { width: box.width, height: box.height },
    })
    if (!rect) return []
    const left = Math.max(inset, x + rect.origin.x)
    const top = Math.max(0, y + rect.origin.y)
    const right = Math.min(inset + viewport.clientWidth, x + rect.origin.x + rect.size.width)
    const bottom = Math.min(viewport.clientHeight, y + rect.origin.y + rect.size.height)
    return right > left && bottom > top ? [{ left, top, width: right - left, height: bottom - top }] : []
  })
}

function useProjection(reader: PdfReader, host: React.RefObject<HTMLDivElement | null>, active: boolean) {
  const [layout, setLayout] = React.useState<DOMRect | null>(null)
  React.useLayoutEffect(() => {
    const node = host.current
    if (!active || !node) return
    let frame = 0
    const update = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        setLayout(node.getBoundingClientRect())
      })
    }
    setLayout(node.getBoundingClientRect())
    const observer = new ResizeObserver(update)
    observer.observe(node)
    const subscriptions = [
      reader.scroll.onScroll(update), reader.scroll.onLayoutChange(update),
      reader.viewport.onViewportChange(update), reader.zoom.onStateChange(update),
    ]
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      subscriptions.forEach(unsubscribe => unsubscribe())
    }
  }, [active, reader, host])
  return active ? layout : null
}

export function PdfSelectionActions({ fileId, reader }: { fileId: string; reader: PdfReader }) {
  const { t } = useTranslation()
  const reduceMotion = useReducedMotionConfig()
  const assist = useFileAssist()
  const workspace = useOptionalWorkspaceFiles()
  const file = assist?.activeFile
  const active = assist?.native && file?.id === fileId
  const selection = usePreviewSelection()
  const selected = active && selection?.kind === "pdf" && selection.file.id === fileId ? selection : null
  const host = React.useRef<HTMLDivElement>(null)
  const menu = React.useRef<HTMLDivElement>(null)
  const [typing, setTyping] = React.useState(false)
  const [revealed, setRevealed] = React.useState<PdfFileAnnotation | null>(null)
  const pending = workspace?.pendingAnnotation
  const clearPending = workspace?.clearPendingAnnotation
  const reportError = assist?.reportError
  const focus = assist?.view.focus
  const position = assist?.items.find(item => item.annotation.selectionId === focus?.id)?.position
  const showPins = active && assist.enabled && !assist.view.hidden && assist.items.length > 0
  const layout = useProjection(reader, host, Boolean(showPins || selected))
  useTouchSelection(reader, host)

  React.useEffect(() => {
    if (assist?.enabled && !reader.selection.getState().selection) reader.interaction.activateDefaultMode()
  }, [reader, assist?.enabled])

  React.useEffect(() => {
    if (active && focus && !focus.edit && position && "boxes" in position) locate(reader, position.boxes[0])
  }, [active, reader, focus, position])

  React.useEffect(() => {
    setRevealed(null)
    reader.selection.clear()
    return reader.selection.onBeginSelection(() => {
      setRevealed(null)
      reportError?.(null)
    })
  }, [reader, assist?.clearEpoch, reportError])

  React.useEffect(() => {
    if (!active) return
    const finish = () => {
      // EmbedPDF tracks drags per page. A release on another page can leave
      // the range in progress even after all page handlers have run.
      const { selecting, selection } = reader.selection.getState()
      if (!selecting) return
      // Identical ranges are deduplicated by the selection change emitter.
      reader.selection.clear()
      if (!selection) return
      void reader.selection.setSelection(selection).toPromise().catch(() => {
        reportError?.(t("filePreview.pdf.selectionFailed"))
      })
    }
    document.addEventListener("pointerup", finish)
    return () => document.removeEventListener("pointerup", finish)
  }, [active, reader, reportError, t])

  React.useEffect(() => {
    if (!active || pending?.kind !== "pdf" || pending.filePath !== file?.path) return
    const { start, end } = pending.glyphRange
    reader.selection.clear()
    setRevealed(null)
    const fail = () => {
      reportError?.(t("filePreview.officeAssist.fileChanged"))
      clearPending?.(pending.selectionId)
    }
    if ((pending.fileRevision && pending.fileRevision !== file.revision) || end.pageIndex >= reader.scroll.getTotalPages()) {
      fail()
      return
    }
    let cancelled = false
    reader.selection.setSelection({
      start: { page: start.pageIndex, index: start.glyphIndex },
      end: { page: end.pageIndex, index: end.glyphIndex },
    }).wait(() => {
      if (cancelled) return
      setRevealed(pending)
      reportError?.(null)
      clearPending?.(pending.selectionId)
    }, () => { if (!cancelled) fail() })
    return () => { cancelled = true }
  }, [active, pending, reader, file?.path, file?.revision, reportError, clearPending, t])

  React.useEffect(() => {
    if (!revealed || !selected) return
    if (selected.text !== revealed.selectedText || !selected.boxes?.length) {
      reader.selection.clear()
      reportError?.(t("filePreview.officeAssist.fileChanged"))
      setRevealed(null)
      return
    }
    locate(reader, selected.boxes[0])
  }, [reader, revealed, selected, reportError, t])

  React.useEffect(() => {
    if (!selected) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) reader.selection.clear()
    }
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      if (event.key === "Escape") {
        event.preventDefault()
        reader.selection.clear()
        host.current?.closest<HTMLElement>("[data-pdf-preview]")?.focus({ preventScroll: true })
      } else if (event.key === "Tab" && !event.shiftKey && menu.current && !menu.current.contains(document.activeElement)) {
        event.preventDefault()
        menu.current.querySelector<HTMLElement>("button")?.focus({ preventScroll: true })
      }
    }
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("keydown", key)
    }
  }, [reader, selected])

  const project = React.useMemo(() => layout && projection(reader, layout), [reader, layout])
  const current = React.useMemo(() => selected?.boxes && project
    ? project(selected.boxes).at(revealed ? 0 : -1) : null, [selected, project, revealed])
  const anchor = React.useMemo(() => {
    if (!current || !layout || revealed || !selected?.text?.trim()) return null
    const top = layout.top + current.top
    return { top, bottom: top + current.height, left: layout.left + current.left, width: current.width }
  }, [current, layout, revealed, selected])
  const pin = createPinLayout(layout ? { left: 0, top: 0, width: layout.width } : undefined)

  return <>
    <div ref={host} className="pointer-events-none absolute inset-0 z-1 overflow-hidden">
      {project && showPins && assist.items.map(({ annotation, position }) => {
        if (!position || !("boxes" in position)) return null
        const rects = project(position.boxes)
        const focused = focus?.id === annotation.selectionId
        return rects.map((rect, i) => (
          <div key={annotation.selectionId + ":" + i} data-pdf-annotation={annotation.index}
            className={cn("absolute rounded-xs bg-blue-500/20", focused && "bg-blue-500/30 ring-1 ring-blue-500/60")} style={rect}>
            {i === 0 && <AnnotationPin index={annotation.index} active={focused} style={pin(rect)}
              onClick={() => assist.view.locate(annotation.selectionId, true)} />}
          </div>
        ))
      })}
      {current && (typing || revealed) && assist && <div className="absolute" style={current} data-pdf-reveal={revealed?.selectionId}>
        <AnnotationPin active index={revealed?.index ?? assist.nextIndex} style={pin(current)} />
      </div>}
      {!assist?.enabled && assist?.error && <p role="alert" className="absolute inset-x-3 bottom-3 rounded-md border bg-popover p-2 text-xs text-popover-foreground shadow-selection-actions">{assist.error}</p>}
    </div>
    <SelectionActionsPopover kind="file" menuRef={menu} anchorRect={anchor} instant={Boolean(reduceMotion)}
      label={t("filePreview.selectionMenuLabel")} openInputActionId={assist?.enabled ? "ask-agent" : undefined}
      onInputOpenChange={setTyping}
      actions={[{
        id: "copy", icon: <CopyIcon />, label: t("agentMessage.copy"),
        onSelect: () => {
          if (!selected?.text) return
          void writeClipboardText(selected.text).catch(() => reportError?.(t("agentMessage.copyFailed")))
          reader.selection.clear()
        },
      }, {
        id: "ask-agent", icon: <BotMessageSquareIcon />, label: t("annotations.action"),
        input: {
          placeholder: t("annotations.placeholder"), confirmLabel: t("annotations.save"), onOpen: assist?.start,
          onDismiss: assist?.pauseInput, onDraft: question => {
            if (file && selected?.text && selected.boxes?.length) assist?.remember(question, {
              kind: "pdf", filePath: file.path, fileRevision: file.revision,
              selectedText: selected.text, glyphRange: selected.glyphRange,
            }, { boxes: selected.boxes })
          },
          onConfirm: question => {
            if (!active || !file || !selected?.text || !selected.boxes?.length) return
            assist.addSelection({
              kind: "pdf", filePath: file.path, fileRevision: file.revision,
              selectedText: selected.text, glyphRange: selected.glyphRange,
            }, { boxes: selected.boxes }, question)
            reader.selection.clear()
          },
        },
      }]} />
  </>
}
