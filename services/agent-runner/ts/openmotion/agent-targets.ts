import { readFile, stat } from 'node:fs/promises'
import { parseHTMLContent } from '@hyperframes/core/compiler'
import type { AgentAction, AgentTarget } from './shared/agent-activity.ts'

const maxTargets = 4
const maxBytes = 256 * 1024

// Use authored IDs or Studio's stable IDs, never child positions.
function elements(source: string) {
  const doc = parseHTMLContent(source)
  const roots = [doc, ...Array.from(doc.querySelectorAll('template'), node => node.content)]
  const nodes = new Map<string, Element | null>()
  for (const root of roots) {
    for (const node of root.querySelectorAll('[id], [data-hf-id]')) {
      const id = node.id || node.getAttribute('data-hf-id')
      if (!id || id.length > 128 || node.matches('script, style, template, html, head, body, link, meta, title')) continue
      if (node.hasAttribute('data-composition-id') && !node.hasAttribute('data-track-index')) continue
      const key = (node.id ? 'id:' : 'hf:') + id
      nodes.set(key, nodes.has(key) ? null : node)
    }
  }
  return nodes
}

function ownText(node: Element) {
  return Array.from(node.childNodes, child => child.nodeType === 3 ? child.textContent : '').join('').trim()
}

function changedAction(before: Element | undefined, after: Element | undefined): AgentAction | undefined {
  if (!before) return 'add'
  if (!after) return 'remove'
  const differs = (key: string) => before.getAttribute(key) !== after.getAttribute(key)
  if (differs('data-duration') || differs('data-end')) return 'duration'
  if (differs('data-start') || differs('data-track-index')) return 'move'
  if (ownText(before) !== ownText(after)) {
    return after.closest('[data-timeline-role="caption"], [data-track-kind="captions"]') ? 'caption' : 'text'
  }
  if (before.tagName !== after.tagName || [...before.attributes, ...after.attributes]
    .some(attr => attr.name !== 'data-hf-id' && differs(attr.name))) return 'edit'
}

function inspect(file: string, previous: string, next: string): AgentTarget[] {
  const before = elements(previous)
  const after = elements(next)
  const targets: AgentTarget[] = []
  for (const key of new Set([...after.keys(), ...before.keys()])) {
    const a = before.get(key)
    const b = after.get(key)
    if (a === null || b === null) continue
    const action = changedAction(a, b)
    if (!action) continue
    const timeline = (b ?? a)!.hasAttribute('data-track-index')
    const identity = key.startsWith('id:') ? { elementId: key.slice(3) } : { hfId: key.slice(3) }
    targets.push({ action, file, ...identity, timeline })
    if (targets.length === maxTargets) break
  }
  return targets
}

export interface EditedSource {
  path: string
  content: string
  previous?: string
}

// Only inspect bounded HTML snapshots already staged for the accepted write.
// Complex scripts, styles, and oversized documents get an area marker.
export async function editTargets(files: EditedSource[]) {
  const targets: AgentTarget[] = []
  let remaining = maxBytes
  for (const file of files) {
    if (targets.length >= maxTargets) break
    if (file.path.endsWith('.html') && remaining > 0) {
      try {
        const bytes = Buffer.byteLength(file.content) + (file.previous ? (await stat(file.previous)).size : 0)
        if (bytes <= remaining) {
          remaining -= bytes
          const old = file.previous ? await readFile(file.previous, 'utf8') : ''
          const changes = inspect(file.path, old, file.content)
          if (changes.length) {
            targets.push(...changes.slice(0, maxTargets - targets.length))
            continue
          }
        }
      } catch (error) {
        // Cursor diagnostics must never turn an otherwise valid transaction into a failed edit.
        console.warn('Could not locate the edited element for the Studio cursor', error)
      }
    }
    targets.push({ file: file.path, action: /\.(srt|vtt)$/i.test(file.path) ? 'caption' : 'edit' })
  }
  return targets
}
