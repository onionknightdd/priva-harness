import {
  CommandsPlugin, InteractionManagerPlugin, ScrollPlugin, SearchPlugin, SelectionPlugin, ThumbnailPlugin,
  UIPlugin, ViewportPlugin, ZoomMode, ZoomPlugin,
  type PDFViewerConfig, type PluginRegistry, type ThemePreference, type UISchema,
} from "@embedpdf/react-pdf-viewer"

const PDF_DISABLED_CATEGORIES = [
  "annotation",
  "redaction",
  "insert",
  "form",
  "history",
  "panel-comment",
  "panel-search",
  "panel-sidebar",
  "document-menu",
  "document-open",
  "document-close",
  "document-print",
  "document-protect",
  "document-export",
  "document-capture",
  "document-fullscreen",
]

// Read-only Skill previews keep the built-in copy menu. File previews use
// the shared actions once the selection plugin has authorized text extraction.
const PDF_UI: UISchema = {
  id: "file-preview",
  version: "1.0.0",
  toolbars: {},
  menus: {},
  modals: {},
  sidebars: {
    "outline-panel": {
      id: "outline-panel",
      position: { placement: "left", slot: "main" },
      width: "220px",
      content: { type: "component", componentId: "outline-sidebar" },
    },
  },
  selectionMenus: {
    selection: {
      id: "selection",
      items: [{ type: "command-button", id: "copy-selection", commandId: "selection:copy", variant: "icon" }],
    },
  },
}

const PDF_COLORS = {
  background: { app: "var(--pdf-canvas)", surface: "var(--card)", surfaceAlt: "var(--muted)", elevated: "var(--popover)" },
  foreground: { primary: "var(--foreground)", secondary: "var(--muted-foreground)" },
  border: { default: "var(--border)", subtle: "var(--border)" },
}

export function pdfConfig(source: string, preference: ThemePreference, locale: string, fileActions: boolean): PDFViewerConfig {
  return {
    src: source,
    worker: true,
    tabBar: "never",
    ui: { schema: fileActions ? { ...PDF_UI, selectionMenus: {} } : PDF_UI },
    i18n: { defaultLocale: locale },
    zoom: { defaultZoomLevel: ZoomMode.FitWidth },
    viewport: { viewportGap: 12 },
    scroll: { defaultPageGap: 12 },
    thumbnails: { width: 128, autoScroll: false },
    fonts: {
      ui: {
        family: "Inter, system-ui, sans-serif",
        stylesheetUrl: null,
      },
      signature: null,
    },
    theme: { preference, light: PDF_COLORS, dark: PDF_COLORS },
    disabledCategories: PDF_DISABLED_CATEGORIES,
    selection: {
      maxCachedGeometries: 80,
      menuHeight: 40,
      minSelectionDragDistance: 2,
      toleranceFactor: 1.25,
    },
  }
}

export function getPdfReader(registry: PluginRegistry, documentId: string) {
  const scroll = registry.getPlugin<ScrollPlugin>(ScrollPlugin.id)?.provides()
  const zoom = registry.getPlugin<ZoomPlugin>(ZoomPlugin.id)?.provides()
  const search = registry.getPlugin<SearchPlugin>(SearchPlugin.id)?.provides()
  const thumbnails = registry.getPlugin<ThumbnailPlugin>(ThumbnailPlugin.id)?.provides()
  const commands = registry.getPlugin<CommandsPlugin>(CommandsPlugin.id)?.provides()
  const ui = registry.getPlugin<UIPlugin>(UIPlugin.id)?.provides()
  const selection = registry.getPlugin<SelectionPlugin>(SelectionPlugin.id)?.provides()
  const viewport = registry.getPlugin<ViewportPlugin>(ViewportPlugin.id)?.provides()
  const interaction = registry.getPlugin<InteractionManagerPlugin>(InteractionManagerPlugin.id)?.provides()
  if (!scroll || !zoom || !search || !thumbnails || !commands || !ui || !selection || !viewport || !interaction) throw new Error("PDF reader plugins unavailable")
  return {
    interaction: interaction.forDocument(documentId),
    enablePanSelection: () => selection.enableForMode("panMode", { enableSelection: true, showSelectionRects: true }, documentId),
    selection: selection.forDocument(documentId), viewport: viewport.forDocument(documentId), gap: viewport.getViewportGap(),
    scroll: scroll.forDocument(documentId), zoom: zoom.forDocument(documentId),
    search: search.forDocument(documentId), commands: commands.forDocument(documentId),
    thumbnails: thumbnails.forDocument(documentId),
    ui: ui.forDocument(documentId),
  }
}

export type PdfReader = ReturnType<typeof getPdfReader>
