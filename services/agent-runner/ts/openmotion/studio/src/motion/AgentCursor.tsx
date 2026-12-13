import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgentAction, AgentActivity, AgentTarget } from '../../../shared/agent-activity'
import { useI18n } from '../i18n/I18n'
import { usePlayerStore } from '../player/store/playerStore'
import { usePreviewIframeStore } from '../player/store/previewIframeStore'
import { agentCursorPosition, followsPreview } from './agentCursorPosition'
import './agent-cursor.css'

const labels: Record<AgentAction, string> = {
  import: 'Importing media', restore: 'Restoring version', edit: 'Editing composition',
  duration: 'Adjusting duration', move: 'Moving clip', add: 'Adding element',
  remove: 'Removing element', text: 'Editing text', caption: 'Editing captions',
}

function useAgentTarget(projectId: string) {
  const [target, setTarget] = useState<AgentTarget>()
  useEffect(() => {
    let operation: string | undefined
    let visits: number | undefined
    let expiry: number | undefined
    let remaining = 0
    const clear = () => {
      clearTimeout(visits)
      clearTimeout(expiry)
      operation = undefined
      remaining = 0
      setTarget(undefined)
    }
    const receive = (event: Event) => {
      const message = (event as CustomEvent<AgentActivity>).detail
      if (document.hidden || message.projectId !== projectId) return
      if (message.phase === 'start') {
        clear()
        operation = message.operationId
        const targets = message.targets
        const visit = (index: number) => {
          setTarget(targets[index])
          remaining = targets.length - index - 1
          if (remaining) visits = window.setTimeout(() => visit(index + 1), 650)
        }
        visit(0)
        // Expire even if the stream disconnects before the terminal event.
        expiry = window.setTimeout(clear, 12_000)
      } else if (message.operationId === operation) {
        if (message.phase === 'cancel') return clear()
        clearTimeout(expiry)
        expiry = window.setTimeout(clear, remaining * 650 + 1600)
      }
    }
    window.addEventListener('motion-agent-activity', receive)
    document.addEventListener('visibilitychange', clear)
    return () => {
      window.removeEventListener('motion-agent-activity', receive)
      document.removeEventListener('visibilitychange', clear)
      clearTimeout(visits)
      clearTimeout(expiry)
    }
  }, [projectId])
  return target
}

export function AgentCursor({ projectId }: { projectId: string }) {
  const { t } = useI18n()
  const target = useAgentTarget(projectId)
  const cursor = useRef<HTMLDivElement>(null)
  const label = useRef<HTMLSpanElement>(null)
  const action = target ? t(labels[target.action]) : ''

  useLayoutEffect(() => {
    const node = cursor.current
    if (!node || !label.current) return
    if (!target) {
      node.removeAttribute('data-visible')
      return
    }
    // Keep the previous label during fade-out. Geometry updates never render React.
    label.current.textContent = action
    let frame = 0
    const place = () => {
      frame = 0
      const point = agentCursorPosition(target)
      if (!point) {
        node.removeAttribute('data-visible')
        return
      }
      node.dataset.scope = point.scope
      node.toggleAttribute('data-moving', node.hasAttribute('data-visible'))
      node.toggleAttribute('data-left', point.x + node.offsetWidth > innerWidth - 8)
      node.toggleAttribute('data-above', point.y + node.offsetHeight > innerHeight - 8)
      node.style.transform = 'translate3d(' + Math.round(point.x) + 'px,' + Math.round(point.y) + 'px,0)'
      node.setAttribute('data-visible', '')
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place) }
    place()
    const observer = new ResizeObserver(schedule)
    for (const el of document.querySelectorAll('[data-timeline-scroll-viewport], [data-testid="preview-zoom-stage"]')) {
      observer.observe(el)
    }
    const followPlayback = followsPreview(target)
    const unsubscribe = usePlayerStore.subscribe((next, prev) => {
      if (next.elements !== prev.elements || next.manualZoomPercent !== prev.manualZoomPercent ||
          next.zoomMode !== prev.zoomMode || (followPlayback && next.currentTime !== prev.currentTime)) schedule()
    })
    const unsubscribePreview = usePreviewIframeStore.subscribe(schedule)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    return () => {
      observer.disconnect()
      unsubscribe()
      unsubscribePreview()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      cancelAnimationFrame(frame)
    }
  }, [target, action])

  return createPortal(<>
    <div ref={cursor} className="motion-agent-cursor" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
        <path d="M2 2 21 10.5 12.6 13 9.8 21Z" stroke="var(--motion-panel)" strokeWidth="1.8" strokeLinejoin="round" />
      </svg>
      <div className="motion-agent-label">Agent<span ref={label} /></div>
    </div>
    <span className="sr-only" role="status">{action && 'Agent · ' + action}</span>
  </>, document.body)
}
