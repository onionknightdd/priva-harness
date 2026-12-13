import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import type { GenerateInput, GenerationJob, Modality } from './gatewayClient';
import type { MediaPopoverAnchor } from './mediaPopoverPosition';
import './media-gateway.css';

export type MediaPlacement = { start: number; duration: number; track: number };
export type SelectedMedia = { key: string; elementId: string; path: string; src: string; sourceFile?: string; modality: Modality; label: string };
export type TimelineMediaTarget = { projectId: string; compositionId: string; place: (asset: string, placement: MediaPlacement) => Promise<void>; replace?: (asset: string, selection: SelectedMedia) => Promise<void>; importFiles: (files: File[]) => Promise<void>; currentPlacement: () => MediaPlacement };
export type MediaRequest = { id: string; modality?: Modality; prompt?: string; usage?: GenerateInput['usage'];
  placement?: MediaPlacement; target?: TimelineMediaTarget; onComplete?: (job: GenerationJob) => void;
  selection?: SelectedMedia; intent?: 'edit'; anchor?: MediaPopoverAnchor };
type GatewayUI = { openSettings: () => void; openGenerator: (input?: Omit<MediaRequest, 'id' | 'target'>) => void;
  bindTimeline: (target: TimelineMediaTarget | null) => void; importFiles: () => void; importSelection: (files: File[]) => void; generationOpen: boolean };
const MediaGatewayContext = createContext<GatewayUI | null>(null);
export const useMediaGateway = () => useContext(MediaGatewayContext);

export function MediaGatewayProvider({ children }: { children: ReactNode }) {
  const timeline = useRef<TimelineMediaTarget | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const value = useMemo(() => ({
    bindTimeline: (target: TimelineMediaTarget | null) => { timeline.current = target },
    importFiles: () => input.current?.click(), generationOpen: false,
    importSelection: (files: File[]) => {
      if (files.length) void timeline.current?.importFiles(files).catch(error => toast.showToast(String(error), 'error'))
    },
    openGenerator: () => input.current?.click(), openSettings: () => input.current?.click(),
  }), [toast.showToast])
  return <MediaGatewayContext.Provider value={value}>
    {children}
    <input type="file" ref={input} multiple hidden accept="image/*,video/*,audio/*" onChange={e => {
      const files = Array.from(e.target.files ?? [])
      e.target.value = ''
      value.importSelection(files)
    }} />
    <StudioToastViewport {...toast} />
  </MediaGatewayContext.Provider>
}
