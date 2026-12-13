// Embedded Studio entry for Priva.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { IconContext } from '@phosphor-icons/react'
import { StudioApp } from './App'
import { readIconTokens } from './styles/iconTokens'
import { StudioErrorBoundary } from './components/StudioErrorBoundary'
import { useStudioShellContext } from './contexts/StudioContext'
import { useFileManagerContext } from './contexts/FileManagerContext'
import { I18nProvider, isLocale, readLocale, ensureLocaleLoaded } from './i18n/I18n'
import { StudioHostContext } from './motion/StudioHost'
import { MotionHistoryProvider } from './motion/MotionHistoryState'
import { MediaGatewayProvider, useMediaGateway } from './motion/MediaGatewayContext'
import { useStudioAutosave } from './hooks/useStudioAutosave'
import { usePlayerStore } from './player/store/playerStore'
import { liveTime } from './player/store/liveTime'
import { AgentCursor } from './motion/AgentCursor'
import { setStudioTheme } from './utils/studioTheme'
import { subscribeStudioEditSaving, isStudioEditSaving } from './utils/studioPendingEdits'
import { bindThumbnailPageLifecycle } from './player/lib/thumbnailPageLifecycle'
import './styles/studio.css'
import './motion/theme.css'
import './motion/workspace.css'
import '../../packages/design-system/studio.css'
import './motion/application.css'
import './motion/workbench.css'

const params = new URLSearchParams(location.search)
const project = params.get('project')!
const hostOrigin = new URL(document.referrer).origin
const report = (type: string, fields = {}) => parent.postMessage({ type, project, ...fields }, hostOrigin)

function Controls({ setAction }: { setAction: (label: string) => void }) {
  const [visible, setVisible] = useState(false)
  const gateway = useMediaGateway()
  const { projectId, waitForPendingDomEditSaves, writeBlockedReason } = useStudioShellContext()
  const files = useFileManagerContext()
  const placing = usePlayerStore(s => s.pendingAssetDrops.some(drop => !drop.element && !drop.failed))
  const importing = placing || Boolean(files.importBatch?.busy || files.pendingImport)
  const saving = useSyncExternalStore(subscribeStudioEditSaving, isStudioEditSaving) || importing
  const ready = usePlayerStore(s => s.timelineReady)
  useStudioAutosave({ projectId, blocked: !!writeBlockedReason, flush: () => waitForPendingDomEditSaves({ blur: false }) })
  useEffect(() => {
    if (!ready) return
    report('ready', { seconds: usePlayerStore.getState().currentTime })
    // Playback advances outside React. Sample that clock, then send the exact
    // settled position when the user pauses or finishes scrubbing.
    let last = 0
    let trailing: number | undefined
    const publish = (seconds: number) => {
      clearTimeout(trailing)
      last = performance.now()
      report('position', { seconds })
    }
    const stopClock = liveTime.subscribe(seconds => {
      if (usePlayerStore.getState().isPlaying && performance.now() - last >= 250) publish(seconds)
    })
    const stopStore = usePlayerStore.subscribe((state, previous) => {
      if (state.isPlaying || !state.timelineReady) return
      if (previous.isPlaying) publish(state.currentTime)
      else if (state.currentTime !== previous.currentTime) {
        clearTimeout(trailing)
        if (performance.now() - last >= 100) publish(state.currentTime)
        else trailing = window.setTimeout(() => publish(state.currentTime), 100)
      }
    })
    return () => { stopClock(); stopStore(); clearTimeout(trailing) }
  }, [ready])
  useEffect(() => {
    report('saving', { saving, error: writeBlockedReason || '' })
  }, [saving, writeBlockedReason])
  useEffect(() => {
    const receive = async (event: MessageEvent) => {
      if (event.origin !== hostOrigin || event.source !== parent || event.data?.project !== project) return
      const { type, id, theme } = event.data
      if (type === 'visibility') setVisible(event.data.visible === true)
      if (type === 'elementAction' && typeof event.data.label === 'string') setAction(event.data.label)
      if (type === 'annotationSeek' && Number.isFinite(event.data.seconds) && event.data.seconds >= 0) {
        const player = usePlayerStore.getState()
        player.requestPlayback(false)
        player.requestSeek(Math.min(event.data.seconds, player.duration))
      }
      if (type === 'theme') setStudioTheme(theme === 'dark' ? 'dark' : 'light')
      if (type === 'import') gateway?.importSelection(event.data.files)
      if (type !== 'flush') return
      usePlayerStore.getState().requestPlayback(false)
      try {
        if (importing) throw new Error('Wait for the media import to finish.')
        if (writeBlockedReason) throw new Error(writeBlockedReason)
        await waitForPendingDomEditSaves()
        report('saved', { id })
      } catch (error) { report('saved', { id, error: String(error) }) }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [gateway, importing, waitForPendingDomEditSaves, writeBlockedReason, setAction])
  return visible ? <AgentCursor projectId={project} /> : null
}

function AppFrame({ children }: { children: ReactNode }) {
  return <MediaGatewayProvider>{children}</MediaGatewayProvider>
}

function EmbeddedStudio() {
  const [label, setAction] = useState('')
  const HeaderFrame = useCallback(() => <Controls setAction={setAction} />, [])
  const host = useMemo(() => ({
    mvpEditor: true, HeaderFrame, AppFrame,
    elementAction: label ? {
      label, submit: (element: object | null) => report('addElement', { element }),
      viewport: (box: object) => report('annotationViewport', { box }),
    } : undefined,
  }), [HeaderFrame, label])
  return <StudioHostContext.Provider value={host}>
    <StudioErrorBoundary><StudioApp resolvedProjectId={project} /></StudioErrorBoundary>
  </StudioHostContext.Provider>
}

async function mount() {
  const language = params.get('lang')
  const locale = language && isLocale(language) ? language : readLocale()
  await ensureLocaleLoaded(locale)
  bindThumbnailPageLifecycle(window, document)
  createRoot(document.getElementById('root')!).render(
    <IconContext.Provider value={readIconTokens()}>
      <I18nProvider initialLocale={locale}>
        <MotionHistoryProvider>
          <EmbeddedStudio />
        </MotionHistoryProvider>
      </I18nProvider>
    </IconContext.Provider>
  )
}
void mount().catch(error => report('failed', { error: String(error) }))
