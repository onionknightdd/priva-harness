import { useCallback, useEffect, useRef, useState } from 'react';
import { IconButton } from 'open-design-ui/icon-button';
import { Tooltip } from '../components/ui/Tooltip';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import { useStudioShellContext } from '../contexts/StudioContext';
import { useFileManagerContext } from '../contexts/FileManagerContext';
import { useCaptionWorkspace } from './captionWorkspace';

export function TimelineCaptionActions({ onAddToTimeline }: { onAddToTimeline: (path: string) => Promise<boolean> }) {
  const { projectId } = useStudioShellContext();
  return <LocalAudioActions key={projectId} onAddToTimeline={onAddToTimeline} />;
}
function LocalAudioActions({ onAddToTimeline }: { onAddToTimeline: (path: string) => Promise<boolean> }) {
  const { t } = useI18n(), shell = useStudioShellContext(), files = useFileManagerContext();
  const error = useCallback((message: string) => shell.showToast(t(message), 'error'), [shell.showToast, t]);
  const [busy, setBusy] = useState(false);
  const musicInput = useRef<HTMLInputElement>(null);
  const alive = useRef(true), locked = useRef(false);
  const current = useRef(shell);
  current.current = shell;
  const disabled = Boolean(shell.writeBlockedReason) || shell.renderQueue.isRendering;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  return <div className="motion-timeline-caption-actions flex shrink-0 items-center gap-1 border-l border-transparent pl-2 ml-1">
    <input ref={musicInput} type="file" accept="audio/*" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (!file || locked.current || disabled) return;
      locked.current = true; setBusy(true); const composition = shell.activeCompPath;
      void (async () => { try {
        await shell.waitForPendingDomEditSaves(); if (!alive.current || current.current.activeCompPath !== composition) return;
        const paths = await files.uploadProjectFiles([file], 'assets');
        if (!paths.length) throw new Error('No media was imported. Check the file and try again.');
        if (alive.current && current.current.activeCompPath === composition && !current.current.writeBlockedReason && !current.current.renderQueue.isRendering && await onAddToTimeline(paths[0])) shell.showToast(t('Music added to the timeline'), 'info');
      } catch (e) { if (alive.current) error(e instanceof Error ? e.message : 'Could not add music'); }
      finally { locked.current = false; if (alive.current) setBusy(false); } })();
    }} />
    <Tooltip label={t('Manual captions')}><IconButton size="md" variant="ghost" aria-label={t('Manual captions')} disabled={disabled} icon={<RemixIcon name="text" size={16} />} onClick={() => useCaptionWorkspace.getState().open(shell.projectId, { compositionPath: shell.activeCompPath || 'index.html', mode: 'manual' })} /></Tooltip>
    <Tooltip label={t('Add music')}><IconButton size="md" variant="ghost" aria-label={t('Add music')} disabled={disabled || busy} icon={<RemixIcon name="music-2-line" size={16} />} onClick={() => musicInput.current?.click()} /></Tooltip>

  </div>;
}
