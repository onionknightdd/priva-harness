import { useReadingPosition } from "../preview/use-reading-position"
import * as React from "react"
import { MessageCircleCodeIcon } from "lucide-react"
import { useReducedMotionConfig } from "motion/react"
import { useTranslation } from "react-i18next"

import { SelectionActionsPopover } from "@/components/primitives/selection-actions-popover"
import type { SelectionActionsRect } from "@/lib/selection-actions-position"
import type { FileAnnotation } from "@/features/agent-message/file-annotation"
import { AnnotationPin } from "@/features/annotations/annotation-bar"
import { useFileAssist } from "../element-assist/file-assist-provider"

import { sourceSelectionAnchor } from "./source-selection-anchor"
import { sourceRange } from "../element-assist/annotation-recovery"
import { readSourceFileAnnotation } from "./source-file-annotation"

const retainedHighlightName = "file-source-selection"

function readSourceSelection(surface: HTMLElement | null): { rect: SelectionActionsRect; range: Range } | null {
  if (!surface || surface.getClientRects().length === 0 ||
      surface.closest('[hidden], [inert], [aria-hidden="true"]')) return null
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 ||
      !selection.anchorNode || !selection.focusNode ||
      !surface.contains(selection.anchorNode) || !surface.contains(selection.focusNode)) return null
  const text = selection.toString()
  if (!text.trim()) return null
  const range = selection.getRangeAt(selection.rangeCount - 1)
  const backwards = selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset
  const rect = sourceSelectionAnchor(text, backwards, range)
  return rect ? { rect, range: range.cloneRange() } : null
}

export function SourceSelectionActions({ children, filePath, content }: { children: React.ReactNode; filePath: string; content: string }) {
  const { t } = useTranslation()
  const assist = useFileAssist()
  const reduceMotion = Boolean(useReducedMotionConfig())
  const surfaceRef = React.useRef<HTMLDivElement>(null)
  const scrollContainer = () => {
    let node = surfaceRef.current?.parentElement
    while (node && !/(auto|scroll)/.test(getComputedStyle(node).overflowY)) node = node.parentElement
    return node
  }
  useReadingPosition<number>(filePath, !!assist?.enabled, top => {
    scrollContainer()?.scrollTo({ top, behavior: "instant" })
  }, save => {
    const node = scrollContainer()
    const record = () => save(node?.scrollTop ?? 0)
    const timer = () => { clearTimeout(delay); delay = setTimeout(record, 180) }
    let delay: ReturnType<typeof setTimeout>
    node?.addEventListener("scroll", timer)
    record()
    return () => { clearTimeout(delay); node?.removeEventListener("scroll", timer) }
  })
  const menuRef = React.useRef<HTMLDivElement>(null)
  const returnFocus = React.useRef<HTMLElement | null>(null)
  const pointerDown = React.useRef(false)
  const pointerFromSource = React.useRef(false)
  const frame = React.useRef<number | null>(null)
  const retainedRange = React.useRef<Range | null>(null)
  const retainedAnnotation = React.useRef<FileAnnotation | null>(null)
  const retainedHighlight = React.useRef<Highlight | null>(null)
  const restoredInput = React.useRef<HTMLInputElement | null>(null)
  const [anchorRect, setAnchorRect] = React.useState<SelectionActionsRect | null>(null)
  const [keyboard, setKeyboard] = React.useState(false)
  const [typing, setTyping] = React.useState(false)
  const [pins, setPins] = React.useState<{ id: string; index: number; left: number; top: number }[]>([])
  const items = assist?.items
  const focus = assist?.view.focus
  const showPins = assist?.enabled && !assist.view.hidden
  React.useLayoutEffect(() => {
    const surface = surfaceRef.current
    if (!surface || !showPins || !items?.length) return
    const ranges = items.flatMap(item => {
      const range = sourceRange(surface, item)
      return range ? [{ range, id: item.annotation.selectionId, index: item.annotation.index }] : []
    })
    const highlight = new Highlight(...ranges.map(item => item.range))
    CSS.highlights.set("source-annotations", highlight)
    const update = () => {
      const host = surface.getBoundingClientRect()
      const occupied = new Map<number, number>()
      setPins(ranges.flatMap(({ range, id, index }) => {
        if (!surface.contains(range.startContainer) || range.collapsed) return []
        const box = Array.from(range.getClientRects()).find(rect => rect.width > 0)
        if (!box) return []
        const top = Math.max(0, Math.round(box.top - host.top) - 12)
        const left = Math.min(host.width - 26, box.right - host.left, occupied.get(top) ?? Infinity)
        occupied.set(top, left - 26)
        return [{ id, index, top, left: Math.max(0, left) }]
      }))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(surface)
    return () => {
      observer.disconnect()
      if (CSS.highlights.get("source-annotations") === highlight) CSS.highlights.delete("source-annotations")
    }
  }, [items, showPins])
  React.useEffect(() => {
    if (!focus || focus.edit) return
    const item = items?.find(item => item.annotation.selectionId === focus.id)
    if (item && surfaceRef.current) sourceRange(surfaceRef.current, item)?.startContainer.parentElement?.scrollIntoView({ block: "center", inline: "nearest" })
  }, [focus, items])

  const clearRetainedSelection = React.useCallback(() => {
    if (CSS.highlights.get(retainedHighlightName) === retainedHighlight.current) {
      CSS.highlights.delete(retainedHighlightName)
    }
    retainedHighlight.current = null
    retainedRange.current = null
    retainedAnnotation.current = null
    restoredInput.current = null
  }, [])

  React.useEffect(() => {
    clearRetainedSelection()
    setAnchorRect(null)
  }, [assist?.clearEpoch, clearRetainedSelection])

  const syncRetainedHighlight = React.useCallback(() => {
    const range = retainedRange.current
    const surface = surfaceRef.current
    if (!range || !surface) return
    const selection = window.getSelection()
    const native = selection?.rangeCount === 1 ? selection.getRangeAt(0) : null
    if (native && native.startContainer === range.startContainer && native.startOffset === range.startOffset &&
        native.endContainer === range.endContainer && native.endOffset === range.endOffset) {
      if (CSS.highlights.get(retainedHighlightName) === retainedHighlight.current) CSS.highlights.delete(retainedHighlightName)
      return
    }
    if (!retainedHighlight.current) {
      const ranges: Range[] = []
      // Clip to the code itself: a DOM selection can span nonselectable gutters.
      for (const code of surface.querySelectorAll<HTMLElement>("code[data-source-line]")) {
        const clipped = document.createRange()
        clipped.selectNodeContents(code)
        if (range.compareBoundaryPoints(Range.END_TO_START, clipped) >= 0 ||
            range.compareBoundaryPoints(Range.START_TO_END, clipped) <= 0) continue
        if (range.compareBoundaryPoints(Range.START_TO_START, clipped) > 0) clipped.setStart(range.startContainer, range.startOffset)
        if (range.compareBoundaryPoints(Range.END_TO_END, clipped) < 0) clipped.setEnd(range.endContainer, range.endOffset)
        if (!clipped.collapsed) ranges.push(clipped)
      }
      const code = surface.querySelector("code[data-source-line]")
      if (code) {
        const selectionStyle = getComputedStyle(code, "::selection")
        const hasBackground = selectionStyle.backgroundColor !== "rgba(0, 0, 0, 0)" && selectionStyle.backgroundColor !== "transparent"
        surface.style.setProperty("--source-selection-background", hasBackground ? selectionStyle.backgroundColor : "Highlight")
        surface.style.setProperty("--source-selection-color", hasBackground ? selectionStyle.color : "HighlightText")
      }
      retainedHighlight.current = new Highlight(...ranges)
    }
    CSS.highlights.set(retainedHighlightName, retainedHighlight.current)
  }, [])

  const restoreSourceSelection = React.useCallback(() => {
    const range = retainedRange.current
    const selection = window.getSelection()
    if (!range || !selection || !range.startContainer.isConnected || !range.endContainer.isConnected) return
    const current = selection.rangeCount === 1 ? selection.getRangeAt(0) : null
    if (current && current.startContainer === range.startContainer && current.startOffset === range.startOffset &&
        current.endContainer === range.endContainer && current.endOffset === range.endOffset) return
    selection.removeAllRanges()
    selection.addRange(range.cloneRange())
  }, [])

  const syncSelection = React.useCallback(() => {
    if (document.querySelector('[data-slot="context-menu-content"]')) {
      clearRetainedSelection()
      setAnchorRect(null)
      return
    }
    if (menuRef.current?.contains(document.activeElement)) {
      syncRetainedHighlight()
      return
    }
    returnFocus.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : surfaceRef.current
    const selected = readSourceSelection(surfaceRef.current)
    clearRetainedSelection()
    retainedRange.current = selected?.range ?? null
    if (selected && surfaceRef.current) {
      retainedAnnotation.current = readSourceFileAnnotation(surfaceRef.current, selected.range, filePath, content)
    }
    setAnchorRect(selected?.rect ?? null)
  }, [clearRetainedSelection, content, filePath, syncRetainedHighlight])

  React.useEffect(() => {
    const cancelFrame = () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
    }
    const dismiss = () => {
      cancelFrame()
      clearRetainedSelection()
      setAnchorRect(null)
    }
    const cancelPointer = () => {
      pointerDown.current = false
      pointerFromSource.current = false
      dismiss()
    }
    const onPointerCancel = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      cancelPointer()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      setKeyboard(false)
      pointerDown.current = true
      pointerFromSource.current = event.target instanceof Node && Boolean(surfaceRef.current?.contains(event.target))
      dismiss()
    }
    const onPointerUp = (event: PointerEvent) => {
      const fromSource = pointerFromSource.current
      pointerDown.current = false
      pointerFromSource.current = false
      if (!fromSource || event.button !== 0 ||
          (event.target instanceof Node && menuRef.current?.contains(event.target))) return
      cancelFrame()
      frame.current = requestAnimationFrame(() => {
        frame.current = null
        syncSelection()
      })
    }
    const onSelectionChange = () => {
      if (!pointerDown.current) syncSelection()
    }
    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof Node) || !menuRef.current?.contains(event.target)) return
      if (event.target instanceof HTMLInputElement) {
        if (restoredInput.current === event.target) return
        restoredInput.current = event.target
      }
      // Restore on entering the control, never while the input is selecting text.
      restoreSourceSelection()
      syncRetainedHighlight()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      setKeyboard(true)
      const menu = menuRef.current
      if (!menu || menu.querySelector('[role="toolbar"][inert]')) return
      if (event.key === "Escape") {
        if (menu.contains(document.activeElement)) returnFocus.current?.focus()
        window.getSelection()?.removeAllRanges()
        dismiss()
      } else if (event.key === "Tab" && !event.shiftKey && !menu.contains(document.activeElement)) {
        event.preventDefault()
        menu.querySelector<HTMLButtonElement>("button")?.focus()
      }
    }
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      dismiss()
    }
    const surface = surfaceRef.current
    const observer = new MutationObserver(() => {
      if (surface?.closest('[hidden], [inert], [aria-hidden="true"]')) dismiss()
    })
    for (let node = surface?.parentElement; node; node = node.parentElement) {
      observer.observe(node, { attributes: true, attributeFilter: ["hidden", "inert", "aria-hidden"] })
    }
    const resizeObserver = new ResizeObserver(dismiss)
    if (surface) resizeObserver.observe(surface)
    document.addEventListener("pointerdown", onPointerDown, true)
    document.addEventListener("pointerup", onPointerUp, true)
    document.addEventListener("pointercancel", onPointerCancel, true)
    document.addEventListener("selectionchange", onSelectionChange)
    document.addEventListener("focusin", onFocusIn)
    document.addEventListener("keydown", onKeyDown)
    document.addEventListener("scroll", onScroll, true)
    document.addEventListener("contextmenu", dismiss, true)
    window.addEventListener("resize", dismiss)
    window.addEventListener("blur", cancelPointer)
    return () => {
      cancelFrame()
      clearRetainedSelection()
      observer.disconnect()
      resizeObserver.disconnect()
      document.removeEventListener("pointerdown", onPointerDown, true)
      document.removeEventListener("pointerup", onPointerUp, true)
      document.removeEventListener("pointercancel", onPointerCancel, true)
      document.removeEventListener("selectionchange", onSelectionChange)
      document.removeEventListener("focusin", onFocusIn)
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("scroll", onScroll, true)
      document.removeEventListener("contextmenu", dismiss, true)
      window.removeEventListener("resize", dismiss)
      window.removeEventListener("blur", cancelPointer)
    }
  }, [clearRetainedSelection, restoreSourceSelection, syncRetainedHighlight, syncSelection])

  return (
    <div ref={surfaceRef} tabIndex={-1} className="relative min-h-full">
      {children}
      {assist && showPins && items?.length ? pins.map(pin => <AnnotationPin key={pin.id} index={pin.index}
        style={{ left: pin.left, top: pin.top, right: "auto" }} active={focus?.id === pin.id}
        onClick={() => assist.view.locate(pin.id, true)} />) : null}
      {anchorRect && typing && assist && <div className="pointer-events-none fixed z-40"
        style={{ left: anchorRect.left + anchorRect.width, top: anchorRect.top }}>
        <AnnotationPin index={assist.nextIndex} active />
      </div>}
      <SelectionActionsPopover
        anchorRect={assist?.native ? anchorRect : null}
        openInputActionId={assist?.enabled && !keyboard ? "ask-agent" : undefined}
        onInputOpenChange={setTyping}
        instant={reduceMotion || keyboard}
        menuRef={menuRef}
        kind="file"
        label={t("filePreview.selectionMenuLabel")}
        actions={[{
          id: "ask-agent",
          label: t("annotations.action"),
          icon: <MessageCircleCodeIcon aria-hidden="true" />,
          input: {
            placeholder: t("annotations.placeholder"),
            confirmLabel: t("annotations.save"),
            onOpen: assist?.start,
            onDismiss: assist?.pauseInput, onDraft: question => {
              const annotation = retainedAnnotation.current
              if (annotation?.kind === "text" && retainedRange.current) assist?.remember(question, annotation, { range: retainedRange.current })
            },
            onConfirm: (question) => {
              const annotation = retainedAnnotation.current
              const range = retainedRange.current
              if (annotation?.kind !== "text" || !range || !assist) return
              assist.addSelection(annotation, { range }, question)
              clearRetainedSelection()
              setAnchorRect(null)
              window.getSelection()?.removeAllRanges()
            },
          },
        }]}
      />
    </div>
  )
}
