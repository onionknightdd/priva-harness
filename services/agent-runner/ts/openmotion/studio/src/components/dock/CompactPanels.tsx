// Only the side panels move into a sheet. Keep the editor's preview and
// timeline mounted in the original Dock so resizing preserves the playhead.
import { useEffect, type ReactNode } from 'react'
import { create } from 'zustand'
import { useI18n } from '../../i18n/I18n'
import { SHEET_DOCK_WIDTH } from "./dockLayout"
import { PANEL_DEFINITIONS, type PanelId } from './panelRegistry'

const tabs: PanelId[] = ['assets', 'compositions', 'design', 'layers', 'captions']
const media = matchMedia(`(max-width: ${SHEET_DOCK_WIDTH - 1}px)`)
export const useCompact = create<{ enabled: boolean; active: PanelId | null }>(() => ({
  enabled: media.matches, active: null,
}))
media.addEventListener('change', () => useCompact.setState({ enabled: media.matches, active: null }))

export function showPanel(id: PanelId) {
  if (!media.matches || !tabs.includes(id)) return false
  useCompact.setState({ active: id })
  return true
}
const close = () => {
  const { active } = useCompact.getState()
  useCompact.setState({ active: null })
  if (active) document.querySelector<HTMLButtonElement>('[data-compact-tab="' + active + '"]')?.focus({ preventScroll: true })
}

export function CompactTabs() {
  const { t } = useI18n()
  const { enabled, active } = useCompact()
  useEffect(() => {
    if (!active) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) close() }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [active])
  if (!enabled) return null
  return <nav data-compact-tabs="" className="flex h-11 shrink-0 items-center gap-1 overflow-x-auto border-t border-border">
    {tabs.map(id => <button key={id} data-compact-tab={id} aria-pressed={active === id}
      title={t(PANEL_DEFINITIONS[id].title)}
      className="h-10 min-w-0 flex-1 truncate rounded-md px-1 text-step-12 aria-pressed:bg-bg-2"
      onClick={() => active === id ? close() : showPanel(id)}>{t(PANEL_DEFINITIONS[id].title)}</button>)}
  </nav>
}

export function CompactPanel({ id, children }: { id: PanelId; children: ReactNode }) {
  const { t } = useI18n()
  const opened = useCompact(state => state.active === id)
  if (!opened && id !== 'captions') return null
  const title = t(PANEL_DEFINITIONS[id].title)
  return <section aria-label={title} data-compact-panel={id} hidden={!opened}
    className="workbench-sheet min-h-0 shrink-0 overflow-hidden border-t border-border">
    <div className="flex h-9 items-center justify-between px-3 text-step-12">
      <strong>{title}</strong>
      <button aria-label={t('Close')} className="size-9 text-base" onClick={close}>×</button>
    </div>
    <div className="workbench-sheet-body h-[calc(100%-2.25rem)] overflow-auto overscroll-contain">{children}</div>
  </section>
}
