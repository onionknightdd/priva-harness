import { useCompact } from '../components/dock/CompactPanels';
import { useEffect, useState } from 'react';
import { useDockLayoutStore } from '../components/dock/dockLayoutStore';

/** Hidden dock tabs retain editing state without doing background discovery. */
export function useCaptionSurfaceActive(panel: 'transcript' | 'captions' | 'timeline') {
  const open = useCompact(state => state.active === panel);
  const visible = useDockLayoutStore(state => state.visiblePanels.has(panel)) || open;
  const [foreground, setForeground] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const update = () => setForeground(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible && foreground;
}
