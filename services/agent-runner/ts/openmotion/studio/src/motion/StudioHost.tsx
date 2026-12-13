import { createContext, useContext, type ReactNode, type ComponentType } from 'react';

/** Product chrome only. Editing, panel state and rendering stay owned by Studio. */
export interface StudioHost {
  elementAction?: { label: string; submit: (element: object | null) => void; viewport: (box: object) => void };
  /** Restrict editor entry points without removing authoring or Agent capabilities. */
  mvpEditor?: boolean;
  brand?: ReactNode;
  projectLabel?: ReactNode;
  headerActions?: ReactNode;
  communityAction?: ReactNode;
  previewAction?: ReactNode;
  historyActions?: ReactNode;
  projectAction?: ReactNode;
  windowMenu?: ReactNode;
  languageMenu?: ReactNode;
  panels?: ReactNode;
  AppFrame?: ComponentType<{ children: ReactNode }>;
  EditorFrame?: ComponentType<{ children: ReactNode }>;
  HeaderFrame?: ComponentType;
  desktopLink?: boolean;
  feedback?: boolean;
  themeToggle?: boolean;
}

export const StudioHostContext = createContext<StudioHost | null>(null);
export const useStudioHost = () => useContext(StudioHostContext);
export const useMvpEditor = () => useStudioHost()?.mvpEditor === true;
