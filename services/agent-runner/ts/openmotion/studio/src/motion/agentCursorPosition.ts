import type { AgentTarget } from '../../../shared/agent-activity'
import { deriveTimelineStoreKeyForDomId, getTimelineElementSourceFile } from '../player/lib/timelineElementHelpers'
import { usePlayerStore } from '../player/store/playerStore'
import { usePreviewIframeStore } from '../player/store/previewIframeStore'

type Point = { x: number; y: number; scope: 'clip' | 'element' | 'area' }

// The same composition can be placed several times in a project.
function unique<T>(matches: ArrayLike<T>): T | undefined {
  return matches.length === 1 ? matches[0] : undefined
}

function inView(x: number, y: number) {
  return x >= 0 && y >= 0 && x < innerWidth && y < innerHeight
}

function area(selector: string): Point | undefined {
  for (const node of document.querySelectorAll(selector)) {
    const box = node.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    if (box.width && box.height && inView(x, y) && node.checkVisibility({ visibilityProperty: true })) {
      return { x, y, scope: 'area' }
    }
  }
}

function clipPosition(key: string, edge: boolean): Point | undefined {
  const clip = unique(document.querySelectorAll<HTMLElement>('[data-clip][data-el-id="' + CSS.escape(key) + '"]'))
  const viewport = clip?.closest('[data-timeline-scroll-viewport]')
  if (!clip || !viewport) return
  const rect = clip.getBoundingClientRect()
  const view = viewport.getBoundingClientRect()
  const left = Math.max(rect.left, view.left)
  const right = Math.min(rect.right, view.right)
  const x = edge ? rect.right - Math.min(4, rect.width / 2) : (left + right) / 2
  const y = rect.top + rect.height / 2
  // A clipped end or a clip under the sticky labels is not a visible trim handle.
  if (x < left || x >= right || y < view.top || y >= view.bottom || !clip.contains(document.elementFromPoint(x, y))) return
  return { x, y, scope: 'clip' }
}

function elementPosition({ elementId, hfId, file }: AgentTarget): Point | undefined {
  const frame = usePreviewIframeStore.getState().iframe
  const doc = frame?.contentDocument
  if (!frame || !doc || !frame.clientWidth || !frame.clientHeight) return
  const selector = elementId ? '#' + CSS.escape(elementId) : '[data-hf-id="' + CSS.escape(hfId!) + '"]'
  const candidates = Array.from(doc.querySelectorAll(selector)).filter(node => (getTimelineElementSourceFile(node) ?? 'index.html') === file)
  const visible = (node: Element) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const el = unique(candidates) ?? unique(candidates.filter(visible))
  if (!el) return
  if (!visible(el)) {
    const parent = el.closest('[data-track-index][id]')
    if (parent) return clipPosition(deriveTimelineStoreKeyForDomId(parent.id, getTimelineElementSourceFile(parent) ?? 'index.html'), false)
    return
  }
  const box = el.getBoundingClientRect()
  if (!box.width || !box.height) return
  const rect = frame.getBoundingClientRect()
  const x = rect.left + (box.left + box.width * 0.65) * rect.width / frame.clientWidth
  const y = rect.top + (box.top + box.height * 0.7) * rect.height / frame.clientHeight
  const view = document.querySelector('[data-preview-pan-surface]')?.getBoundingClientRect()
  if (!view || !inView(x, y) || x < Math.max(view.left, rect.left) || x >= Math.min(view.right, rect.right) ||
      y < Math.max(view.top, rect.top) || y >= Math.min(view.bottom, rect.bottom)) return
  return { x, y, scope: 'element' }
}

export function followsPreview({ elementId, hfId, timeline, action }: AgentTarget) {
  return Boolean(elementId || hfId) && (!timeline || action === 'text' || action === 'caption')
}

export function agentCursorPosition(target: AgentTarget): Point | undefined {
  const { action, file, elementId, hfId, timeline } = target
  if (action === 'import') {
    const assets = area('[data-assets-toolbar], [data-dock-tab="assets"], [data-compact-tab="assets"]')
    if (assets) return assets
  }
  if ((elementId || hfId) && file) {
    const point = followsPreview(target) ? elementPosition(target) : undefined
    if (point) return point
    const key = elementId ? deriveTimelineStoreKeyForDomId(elementId, file)
      : unique(usePlayerStore.getState().elements.filter(el => el.hfId === hfId && (el.sourceFile ?? 'index.html') === file))?.key
    const clip = key && clipPosition(key, action === 'duration')
    if (clip) return clip
  }
  // A nested composition can be represented by its host clip in the master timeline.
  if (file && file !== 'index.html') {
    const host = unique(usePlayerStore.getState().elements.filter(el => el.compositionSrc === file))
    const clip = host && clipPosition(host.key ?? host.id, false)
    if (clip) return clip
  }
  if (action === 'caption') {
    const captions = area('[data-dock-tab="captions"], [data-compact-tab="captions"]')
    if (captions) return captions
  }
  return (timeline ? area('.motion-timeline-toolbar') : undefined)
    ?? area('[data-preview-heading]') ?? area('[data-panel-header-controls="history"]') ?? area('.motion-timeline-toolbar')
}
