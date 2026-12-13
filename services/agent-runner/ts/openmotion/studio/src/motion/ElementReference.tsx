import { useEffect, useRef, type RefObject } from 'react'
import { getPreviewTargetFromPointer } from '../utils/studioPreviewHelpers'
import { resolveDomEditSelection } from '../components/editor/domEditing'
import { liveTime } from '../player/store/liveTime'
import { usePlayerStore } from '../player/store/playerStore'
import type { StudioHost } from './StudioHost'

// Replace edit gestures while annotating. Only source identities and frame-local
// geometry cross the Studio boundary, never the preview document or its media.
export function ElementReference({ action, iframeRef, activeCompositionPath }: {
  action: NonNullable<StudioHost['elementAction']>
  iframeRef: RefObject<HTMLIFrameElement | null>
  activeCompositionPath: string | null
}) {
  const surface = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const frame = iframeRef.current
    if (!frame || !surface.current) return
    let raf = 0
    const update = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const { left, top, width, height } = frame.getBoundingClientRect()
        action.viewport({ left, top, width, height })
      })
    }
    const resize = new ResizeObserver(update)
    resize.observe(frame)
    resize.observe(surface.current)
    const zoom = new MutationObserver(update)
    for (let node: HTMLElement | null = frame; node; node = node.parentElement) {
      zoom.observe(node, { attributes: true, attributeFilter: ['style'] })
    }
    update()
    return () => { cancelAnimationFrame(raf); resize.disconnect(); zoom.disconnect() }
  }, [action, iframeRef])
  const pick = async (x: number, y: number) => {
    const frame = iframeRef.current
    if (!frame?.clientWidth || !frame.clientHeight) return
    const player = usePlayerStore.getState()
    const seconds = player.isPlaying ? liveTime.latest() : player.currentTime
    player.requestPlayback(false)
    const target = getPreviewTargetFromPointer(frame, x, y, activeCompositionPath)
    if (!target) return action.submit(null)
    const selection = await resolveDomEditSelection(target, {
      activeCompositionPath, isMasterView: !activeCompositionPath, skipSourceProbe: true,
    })
    if (!surface.current || !selection?.element.isConnected) return action.submit(null)
    const { element, id, hfId, sourceFile, selector } = selection
    const className = !hfId && !id && selector?.match(/^\.([a-zA-Z0-9_-]+)$/)?.[1]
    const text = selection.textContent?.trim().replace(/\s+/g, ' ')
    const label = (text && text.length <= 80 ? text : selection.label || id || selection.tagName).slice(0, 100)
    const box = element.getBoundingClientRect()
    action.submit({ target: { path: sourceFile, ...(id && { id }), ...(hfId && { hfId }), ...(className && { className }) },
      label, seconds: Math.round(seconds * 1000) / 1000,
      box: { left: box.left / frame.clientWidth, top: box.top / frame.clientHeight,
        width: box.width / frame.clientWidth, height: box.height / frame.clientHeight } })
  }
  // Studio exempts review canvases from the opaque button hover and focus fill.
  return <div ref={surface} className="pointer-events-auto absolute inset-0 z-10 cursor-crosshair"
    role="button" tabIndex={0} aria-label={action.label} data-review-comment-canvas="element" data-studio-keyboard-owner
    onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}
    onClick={event => { event.stopPropagation(); void pick(event.clientX, event.clientY) }}
    onKeyDown={event => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
      const bounds = event.currentTarget.getBoundingClientRect()
      void pick(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
    }} />
}
